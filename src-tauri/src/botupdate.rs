//! Los bots se actualizan solos cuando se actualiza Lirio: al arrancar (y cada 6 h), si el catálogo firmado trae una
//! versión más nueva de un bot INSTALADO POR LIRIO, se actualiza en segundo plano.
//! - Solo bots dentro de la carpeta de datos de Lirio (`…\bots\<id>`): los bots de desarrollo del creador
//!   (`%USERPROFILE%\Projects\…`) nunca se tocan.
//! - Solo con el bot quieto: sin editar nada, sin directo. Si está vigilando, se para, se actualiza y se vuelve a
//!   arrancar. Si está ocupado, se deja para la próxima vuelta.
//! - Se conserva todo lo del amigo: config.yaml, wall_rules.json (su llave de aprobaciones), secrets/, state/, logs/,
//!   vídeos, descargas, modelos, su Python (.venv) y sus carpetas propias. Solo se reemplaza el código del paquete.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

use crate::{catalog, cli, installer, modules::{self, Module}, winutil, AppState};

pub const EVENT: &str = "lirio://bots-actualizacion";
const FIRST_CHECK: Duration = Duration::from_secs(45);
const EVERY: Duration = Duration::from_secs(6 * 3600);

/// Lo que nunca se sobrescribe al actualizar (rutas relativas a la carpeta del bot, en minúsculas).
const KEEP_FILES: &[&str] = &["config.yaml", "wall_rules.json", installer::INSTALL_MARK];
const KEEP_DIRS: &[&str] = &["secrets", "state", "logs", "output", "downloads", "work", "models", "compartido",
                             ".venv", "referencias", "cache"];

/// ¿Este archivo del paquete se puede copiar encima? (no si es algo del amigo)
pub fn replaceable(rel: &Path) -> bool {
    let parts: Vec<String> = rel.components().map(|c| c.as_os_str().to_string_lossy().to_lowercase()).collect();
    let Some(first) = parts.first() else { return false };
    if parts.len() == 1 && KEEP_FILES.iter().any(|k| k.eq_ignore_ascii_case(first)) { return false; }
    if parts.iter().any(|p| p == "secrets" || p == "state" || p == "config.yaml" || p == "wall_rules.json") { return false; }
    if parts.len() > 1 && (KEEP_DIRS.contains(&first.as_str()) || first.starts_with("biblioteca")) { return false; }
    true
}

/// Bot instalado por Lirio (no un bot de desarrollo): vive en `<datos de Lirio>\bots\`.
pub fn managed(data_dir: &Path, m: &Module) -> bool {
    !m.is_sub_bot() && m.dir.starts_with(data_dir.join("bots"))
}

pub fn newer(remote: &str, local: &str) -> bool {
    let parse = |v: &str| v.trim_start_matches('v').split('.').map(|x| x.parse::<u32>().unwrap_or(0)).collect::<Vec<_>>();
    parse(remote) > parse(local)
}

/// Por qué no se puede actualizar ahora (o None si está quieto). `running` = hay que pararlo y volver a arrancarlo.
pub fn busy_reason(view: &Value) -> Option<&'static str> {
    let st = &view["status"];
    if !st["current_job"].is_null() { return Some("está editando"); }
    if st["live"] == true { return Some("estás en directo"); }
    match view["state"].as_str().unwrap_or("") {
        "running" => Some("está trabajando"),
        "installing" | "install_pending" => Some("se está instalando"),
        _ => None,
    }
}

/// Copia encima los archivos del paquete nuevo, saltándose lo del amigo. Devuelve cuántos se copiaron.
pub fn overlay(src: &Path, dst: &Path) -> Result<usize, String> {
    let mut n = 0;
    for e in walk(src)? {
        let rel = e.strip_prefix(src).map_err(|x| x.to_string())?;
        if !replaceable(rel) { continue; }
        let to = dst.join(rel);
        if let Some(p) = to.parent() { std::fs::create_dir_all(p).map_err(|x| x.to_string())?; }
        std::fs::copy(&e, &to).map_err(|x| format!("{}: {x}", rel.display()))?;
        n += 1;
    }
    Ok(n)
}

fn walk(d: &Path) -> Result<Vec<PathBuf>, String> {
    let mut out = vec![];
    for e in std::fs::read_dir(d).map_err(|x| x.to_string())?.flatten() {
        let p = e.path();
        if p.is_dir() { out.extend(walk(&p)?); } else { out.push(p); }
    }
    Ok(out)
}

fn watcher_alive(m: &Module) -> bool {
    let st = modules::read_json(&m.status_path());
    let pid_ok = |v: Option<u64>| v.is_some_and(|p| winutil::pid_alive(p as u32));
    pid_ok(st["pid"].as_u64())
        || std::fs::read_to_string(m.state_file("watch.pid")).ok().and_then(|t| t.trim().parse::<u64>().ok()).is_some_and(|p| pid_ok(Some(p)))
}

/// Actualiza un bot. `say(detalle, percent)` para el progreso.
fn update_one(state: &AppState, m: &Module, entry: &installer::CatalogEntry, base: &str,
              say: &mut dyn FnMut(String, Option<u8>)) -> Result<bool, String> {
    let view = m.view();
    if let Some(why) = busy_reason(&view) { return Err(format!("se actualizará más tarde: {why}")); }
    let was_watching = view["state"] == "watching" && watcher_alive(m);
    let cache = state.data_dir.join("descargas");
    let zip = cache.join(&entry.archivo);
    say(format!("Descargando {} {}", entry.nombre, entry.version), Some(0));
    installer::download(&format!("{base}/{}", entry.archivo), &zip, &entry.sha256, |p| say(format!("Descargando {} {}", entry.nombre, entry.version), Some(p)))?;
    let tmp = m.dir.with_file_name(format!(".{}.nuevo", entry.id));
    let _ = std::fs::remove_dir_all(&tmp);
    installer::extract_zip(&zip, &tmp)?;
    // con el bot vigilando: se para (termina lo que esté haciendo) antes de cambiar su código
    if was_watching {
        say(format!("Parando {} para actualizarlo", entry.nombre), None);
        let _ = cli::run(m, "stop", &[]);
        let t0 = Instant::now();
        while watcher_alive(m) {
            if t0.elapsed() > Duration::from_secs(120) {
                let _ = std::fs::remove_dir_all(&tmp);
                return Err("se actualizará más tarde: no se ha parado a tiempo".into());
            }
            std::thread::sleep(Duration::from_secs(2));
        }
    }
    say(format!("Actualizando {} a {}", entry.nombre, entry.version), None);
    let copied = overlay(&tmp, &m.dir);
    let _ = std::fs::remove_dir_all(&tmp);
    copied?;
    // librerías nuevas, modelos nuevos y comprobación final (reutiliza su Python, su config y su llave)
    let job = installer::InstallJob { entry, base, bots_root: m.dir.parent().unwrap_or(&m.dir), cache: &cache,
                                      approver_public: serde_json::to_value(state.approver.public_info()).unwrap_or(Value::Null),
                                      answers: &json!({}) };
    installer::install_bot(&job, &mut |s| say(s.detalle, s.percent))?;
    Ok(was_watching)
}

/// Una vuelta: busca versiones nuevas y actualiza los bots quietos.
pub fn check(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    if crate::wizard::RUNNING.lock().map(|r| !r.is_empty()).unwrap_or(true) { return; } // hay una instalación en marcha
    let mods: Vec<Module> = modules::discover(&state.config()).0.into_iter().filter(|m| managed(&state.data_dir, m)).collect();
    if mods.is_empty() { return; }
    let Ok((cat, base)) = catalog::fetch() else { return };
    for m in mods {
        let local = m.manifest["version"].as_str().unwrap_or("0").to_string();
        let Some(entry) = cat.bots.iter().find(|b| b.id == m.id && newer(&b.version, &local)) else { continue };
        let emit = |extra: Value| { let _ = app.emit(EVENT, json!({"bot": m.id, "nombre": entry.nombre, "version": entry.version}).as_object()
            .map(|o| { let mut o = o.clone(); if let Some(x) = extra.as_object() { o.extend(x.clone()); } Value::Object(o) }).unwrap_or(extra)); };
        emit(json!({"hecho": false, "detalle": format!("Hay {} {} (tienes {local})", entry.nombre, entry.version), "percent": null}));
        let mut say = |detalle: String, percent: Option<u8>| emit(json!({"hecho": false, "detalle": detalle, "percent": percent}));
        let r = update_one(&state, &m, entry, &base, &mut say);
        let ok = r.is_ok();
        if let Ok(true) = r {
            let _ = match m.task.clone() { Some(t) => cli::start_task(&t), None => cli::spawn_watch(&m) };
        }
        let texto = match &r {
            Ok(_) => format!("{} actualizado a {}", entry.nombre, entry.version),
            Err(e) => format!("{} {}: {e}", entry.nombre, entry.version),
        };
        state.journal.add("actualizacion", Some(&m.id), &texto, ok);
        emit(json!({"hecho": true, "ok": ok, "error": r.err(), "detalle": texto}));
    }
}

pub fn start(app: tauri::AppHandle) {
    std::thread::Builder::new().name("lirio-actualizar-bots".into()).spawn(move || {
        std::thread::sleep(FIRST_CHECK);
        loop {
            check(&app);
            std::thread::sleep(EVERY);
        }
    }).expect("no se pudo arrancar las actualizaciones de los bots");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_overwrites_the_friends_things() {
        for keep in ["config.yaml", "wall_rules.json", "secrets/token.json", "state/status.json", "logs/bot.log",
                     "output/v1/v1.mp4", "downloads/twitch_1.mp4", "models/voces/x.onnx", ".venv/Scripts/python.exe",
                     "biblioteca_musica/calma/a.mp3", "twitch_autoeditor/bots/thumbnail/state/x.json",
                     "twitch_autoeditor/bots/thumbnail/config.yaml", "Config.YAML"] {
            assert!(!replaceable(Path::new(keep)), "{keep}");
        }
        for code in ["aniuzka.json", "requirements.txt", "config.example.yaml", "twitch_autoeditor/pipeline.py",
                     "assets/cover.png", "twitch_autoeditor/stages/state_machine.py"] {
            assert!(replaceable(Path::new(code)), "{code}");
        }
    }

    #[test]
    fn overlay_replaces_code_and_keeps_config_secrets_and_data() {
        let d = tempfile::tempdir().unwrap();
        let (new, bot) = (d.path().join("nuevo"), d.path().join("bot"));
        for (p, t) in [("aniuzka.json", "{\"version\":\"0.6.0\"}"), ("pkg/a.py", "nuevo"), ("config.yaml", "PAQUETE"),
                       ("wall_rules.json", "PAQUETE"), ("secrets/x", "PAQUETE")] {
            std::fs::create_dir_all(new.join(p).parent().unwrap()).unwrap();
            std::fs::write(new.join(p), t).unwrap();
        }
        for (p, t) in [("aniuzka.json", "{\"version\":\"0.5.3\"}"), ("pkg/a.py", "viejo"), ("config.yaml", "MIO"),
                       ("wall_rules.json", "MI LLAVE"), ("secrets/x", "MI TOKEN"), ("output/v.mp4", "VIDEO")] {
            std::fs::create_dir_all(bot.join(p).parent().unwrap()).unwrap();
            std::fs::write(bot.join(p), t).unwrap();
        }
        assert_eq!(overlay(&new, &bot).unwrap(), 2);
        let read = |p: &str| std::fs::read_to_string(bot.join(p)).unwrap();
        assert_eq!(read("pkg/a.py"), "nuevo");
        assert!(read("aniuzka.json").contains("0.6.0"));
        assert_eq!((read("config.yaml").as_str(), read("wall_rules.json").as_str(), read("secrets/x").as_str(), read("output/v.mp4").as_str()),
                   ("MIO", "MI LLAVE", "MI TOKEN", "VIDEO"));
    }

    /// Con los paquetes reales: `cargo test --lib actualizar_real -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn actualizar_real() {
        let root = Path::new(r"C:\Users\carlo\Projects\proyecto-launcher\dist-publicacion");
        let d = tempfile::tempdir().unwrap();
        let (bot, nuevo) = (d.path().join("bots").join("twitch-autoeditor"), d.path().join("nuevo"));
        installer::extract_zip(&root.join("v0.4.4").join("twitch-autoeditor-0.5.3.zip"), &bot).unwrap();
        for (p, t) in [("config.yaml", "MIO"), ("secrets/token.json", "TOKEN"), ("state/status.json", "{}"),
                       ("output/v/v.mp4", "VIDEO"), ("models/voces/k.onnx", "VOZ")] {
            std::fs::create_dir_all(bot.join(p).parent().unwrap()).unwrap();
            std::fs::write(bot.join(p), t).unwrap();
        }
        let rules_before = std::fs::read(bot.join("wall_rules.json")).ok();
        installer::extract_zip(&root.join("v0.4.5").join("twitch-autoeditor-0.6.0.zip"), &nuevo).unwrap();
        let n = overlay(&nuevo, &bot).unwrap();
        let v: Value = serde_json::from_str(&std::fs::read_to_string(bot.join("aniuzka.json")).unwrap()).unwrap();
        assert_eq!(v["version"], "0.6.0");
        for f in walk(&nuevo).unwrap() {
            let rel = f.strip_prefix(&nuevo).unwrap();
            if replaceable(rel) { assert_eq!(std::fs::read(&f).unwrap(), std::fs::read(bot.join(rel)).unwrap(), "{}", rel.display()); }
        }
        let read = |p: &str| std::fs::read_to_string(bot.join(p)).unwrap();
        assert_eq!((read("config.yaml").as_str(), read("secrets/token.json").as_str(), read("output/v/v.mp4").as_str(), read("models/voces/k.onnx").as_str()),
                   ("MIO", "TOKEN", "VIDEO", "VOZ"));
        assert_eq!(std::fs::read(bot.join("wall_rules.json")).ok(), rules_before, "la llave de aprobaciones no se toca");
        println!("{n} archivos del paquete actualizados; config, secretos, estado, vídeos, modelos y wall_rules intactos");
    }

    #[test]
    fn only_bots_installed_by_lirio_and_only_when_idle() {
        assert!(newer("0.6.0", "0.5.3") && !newer("0.5.3", "0.5.3") && !newer("0.5.10", "0.6.0"));
        assert!(busy_reason(&json!({"state": "watching", "status": {"current_job": null}})).is_none());
        assert_eq!(busy_reason(&json!({"state": "watching", "status": {"current_job": {"stage": "render"}}})), Some("está editando"));
        assert_eq!(busy_reason(&json!({"state": "watching", "status": {"live": true}})), Some("estás en directo"));
        assert_eq!(busy_reason(&json!({"state": "running", "status": {}})), Some("está trabajando"));
    }
}
