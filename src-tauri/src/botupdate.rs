//! Los bots se actualizan solos cuando se actualiza Lirio: al arrancar (y cada 6 h), si el catálogo firmado trae una
//! versión más nueva de un bot INSTALADO POR LIRIO, se actualiza en segundo plano.
//! - Solo bots dentro de la carpeta de datos de Lirio (`…\bots\<id>`): los bots de desarrollo del creador
//!   (`%USERPROFILE%\Projects\…`) nunca se tocan.
//! - Solo con el bot quieto: sin editar nada, sin directo. Si está vigilando, se para, se actualiza y se vuelve a
//!   arrancar. Si está ocupado, se deja para la próxima vuelta.
//! - Se conserva todo lo del amigo: config.yaml, wall_rules.json (su llave de aprobaciones), secrets/, state/, logs/,
//!   vídeos, descargas, modelos, su Python (.venv) y sus carpetas propias. Solo se reemplaza el código del paquete.
//!
//! Reinicio solo: si un bot en marcha tiene una versión nueva (actualizado por Lirio, o el código de `Projects`
//! cambió de versión en el PC del creador), Lirio lo para y lo vuelve a arrancar. Nunca a mitad de un trabajo:
//! si está editando o en directo, espera a que termine. La tarjeta del bot lo cuenta («Actualizado a X, reiniciado»).

use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime};
use tauri::{Emitter, Manager};

use crate::{catalog, cli, installer, modules::{self, Module}, winutil, AppState};

pub const EVENT: &str = "lirio://bots-actualizacion";
const FIRST_CHECK: Duration = Duration::from_secs(45);
const EVERY: Duration = Duration::from_secs(6 * 3600);
/// Cada cuánto se mira si un bot en marcha necesita reiniciarse (o si el que estaba ocupado ya terminó).
const TICK: Duration = Duration::from_secs(60);
/// Con una actualización esperando a que el bot termine, se vuelve a mirar el catálogo a los 2 min (no a las 6 h).
const RETRY_BUSY: Duration = Duration::from_secs(120);

/// Lo que cuenta la tarjeta de cada bot: `{texto, tono: ok|espera|error, en}`.
static NOTES: LazyLock<Mutex<HashMap<String, Value>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
/// Versión con la que arrancó cada vigilante: id → (pid, versión). pid 0 = recién arrancado por Lirio.
static SEEN: LazyLock<Mutex<HashMap<String, (u32, String)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
/// Alguna actualización quedó esperando a que el bot termine.
static DEFERRED: AtomicBool = AtomicBool::new(false);

/// Aviso de actualización para la tarjeta del bot (o null).
pub fn note(id: &str) -> Value {
    NOTES.lock().ok().and_then(|n| n.get(id).cloned()).unwrap_or(Value::Null)
}

/// Guarda el aviso; devuelve false si ya era el mismo texto (para no repetir avisos cada minuto).
fn set_note(id: &str, texto: &str, tono: &str) -> bool {
    let Ok(mut n) = NOTES.lock() else { return false };
    if n.get(id).is_some_and(|v| v["texto"] == texto) { return false; }
    n.insert(id.into(), json!({"texto": texto, "tono": tono, "en": chrono::Local::now().to_rfc3339()}));
    true
}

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

const WAIT: &str = "se actualizará en cuanto termine (";

/// pid del vigilante del bot, si está vivo.
fn watcher_pid(m: &Module) -> Option<u32> {
    let st = modules::read_json(&m.status_path());
    let alive = |p: u64| (p > 0 && winutil::pid_alive(p as u32)).then_some(p as u32);
    st["pid"].as_u64().and_then(alive)
        .or_else(|| std::fs::read_to_string(m.state_file("watch.pid")).ok().and_then(|t| t.trim().parse::<u64>().ok()).and_then(alive))
}

fn watcher_alive(m: &Module) -> bool { watcher_pid(m).is_some() }

/// Pide al bot que se pare (termina lo que esté haciendo) y espera hasta 2 min.
fn stop_and_wait(m: &Module) -> Result<(), String> {
    let _ = cli::run(m, "stop", &[]);
    let t0 = Instant::now();
    while watcher_alive(m) {
        if t0.elapsed() > Duration::from_secs(120) { return Err("no se ha parado a tiempo".into()); }
        std::thread::sleep(Duration::from_secs(2));
    }
    Ok(())
}

/// Lo vuelve a arrancar igual que el botón «Arrancar».
fn start_again(m: &Module) -> Result<(), String> {
    match m.task.clone() { Some(t) => cli::start_task(&t), None => cli::spawn_watch(m) }
}

/// ¿El vigilante que está en marcha (pid) es de una versión anterior a la del código actual?
/// Devuelve la versión con la que arrancó (o "anterior" si no se sabe). Sin saber cómo arrancó (Lirio no lo
/// vio arrancar): es antiguo si el manifiesto se cambió después de que arrancara.
pub fn outdated(seen: Option<&(u32, String)>, pid: u32, version: &str,
                manifest_changed: Option<SystemTime>, started: Option<SystemTime>) -> Option<String> {
    match seen {
        Some((p, v)) if *p == pid => (v != version).then(|| v.clone()),
        Some((_, v)) if v == version => None, // lo acaba de arrancar Lirio con esta versión
        _ => match (manifest_changed, started) {
            (Some(c), Some(s)) if c > s + Duration::from_secs(5) => Some("anterior".into()),
            _ => None,
        },
    }
}

/// Actualiza un bot. `say(detalle, percent)` para el progreso.
fn update_one(state: &AppState, m: &Module, entry: &installer::CatalogEntry, base: &str,
              say: &mut dyn FnMut(String, Option<u8>)) -> Result<bool, String> {
    let view = m.view();
    if let Some(why) = busy_reason(&view) { return Err(format!("{WAIT}{why})")); }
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
        if let Err(e) = stop_and_wait(m) {
            let _ = std::fs::remove_dir_all(&tmp);
            return Err(format!("se actualizará más tarde: {e}"));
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
        let busy = busy_reason(&m.view()).map(|why| format!("{WAIT}{why})"));
        if busy.is_none() {
            emit(json!({"hecho": false, "detalle": format!("Hay {} {} (tienes {local})", entry.nombre, entry.version), "percent": null}));
        }
        let mut say = |detalle: String, percent: Option<u8>| emit(json!({"hecho": false, "detalle": detalle, "percent": percent}));
        let r = match busy { Some(e) => Err(e), None => update_one(&state, &m, entry, &base, &mut say) };
        if let Err(e) = &r {
            if e.starts_with(WAIT) {
                // ocupado: no es un fallo; se vuelve a intentar en 2 min, cuando termine
                DEFERRED.store(true, Ordering::Relaxed);
                let texto = format!("Versión {}: {e}", entry.version);
                let nuevo = set_note(&m.id, &texto, "espera");
                if nuevo { state.journal.add("actualizacion", Some(&m.id), &format!("{}: {texto}", entry.nombre), true); }
                // cierra el aviso de progreso; el mensaje solo sale la primera vez
                emit(json!({"hecho": true, "ok": true, "espera": true, "aviso": nuevo, "detalle": format!("{}: {texto}", entry.nombre)}));
                continue;
            }
        }
        let ok = r.is_ok();
        let restarted = match r { Ok(true) => Some(start_again(&m)), _ => None };
        if let Ok(mut s) = SEEN.lock() { s.insert(m.id.clone(), (0, entry.version.clone())); }
        let (texto, tono) = match (&r, &restarted) {
            (Ok(_), Some(Ok(()))) => (format!("Actualizado a {}, reiniciado", entry.version), "ok"),
            (Ok(_), Some(Err(e))) => (format!("Actualizado a {}, pero no se pudo arrancar: {e}", entry.version), "error"),
            (Ok(_), None) => (format!("Actualizado a {}", entry.version), "ok"),
            (Err(e), _) => (format!("No se pudo actualizar a {}: {e}", entry.version), "error"),
        };
        set_note(&m.id, &texto, tono);
        state.journal.add("actualizacion", Some(&m.id), &format!("{}: {texto}", entry.nombre), ok);
        emit(json!({"hecho": true, "ok": ok && tono == "ok", "error": r.err(), "detalle": format!("{}: {texto}", entry.nombre)}));
    }
}

/// Bots en marcha con una versión nueva de su código: se reinician (cuando estén quietos).
pub fn restart_check(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    if crate::wizard::RUNNING.lock().map(|r| !r.is_empty()).unwrap_or(true) { return; }
    let mods = modules::discover(&state.config()).0;
    for m in mods.iter().filter(|m| !m.is_sub_bot() && (m.task.is_some() || m.has_command("watch"))) {
        let Some(pid) = watcher_pid(m) else { continue };
        let version = m.manifest["version"].as_str().unwrap_or("0").to_string();
        let changed = std::fs::metadata(m.dir.join("aniuzka.json")).and_then(|x| x.modified()).ok();
        let started = modules::read_json(&m.status_path())["started_at"].as_str()
            .and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok()).map(SystemTime::from);
        let old = {
            let Ok(mut seen) = SEEN.lock() else { return };
            let old = outdated(seen.get(&m.id), pid, &version, changed, started);
            if old.is_none() { seen.insert(m.id.clone(), (pid, version.clone())); }
            old
        };
        let Some(old) = old else { continue };
        let nombre = m.name();
        let emit = |x: Value| { let mut o = json!({"bot": m.id, "nombre": nombre, "version": version});
            if let (Some(a), Some(b)) = (o.as_object_mut(), x.as_object()) { a.extend(b.clone()); }
            let _ = app.emit(EVENT, o); };
        if let Some(why) = busy_reason(&m.view()) {
            if set_note(&m.id, &format!("Versión {version} lista: se reiniciará en cuanto termine ({why})"), "espera") {
                state.journal.add("reinicio", Some(&m.id), &format!("{nombre}: versión {version} lista, esperando a que termine ({why})"), true);
            }
            continue;
        }
        emit(json!({"hecho": false, "detalle": format!("Reiniciando con la versión {version} (tenía {old})"), "percent": null}));
        let r = stop_and_wait(m).and_then(|_| start_again(m));
        let Ok(mut seen) = SEEN.lock() else { return };
        // pase lo que pase, no se reintenta cada minuto con el mismo vigilante
        seen.insert(m.id.clone(), (if r.is_ok() { 0 } else { pid }, version.clone()));
        drop(seen);
        let (texto, tono) = match &r {
            Ok(()) => (format!("Actualizado a {version}, reiniciado"), "ok"),
            Err(e) => (format!("Versión {version} lista, pero no se pudo reiniciar ({e}): pulsa Parar y Arrancar"), "error"),
        };
        set_note(&m.id, &texto, tono);
        state.journal.add("reinicio", Some(&m.id), &format!("{nombre}: {texto}"), r.is_ok());
        emit(json!({"hecho": true, "ok": r.is_ok(), "error": r.err(), "detalle": format!("{nombre}: {texto}")}));
    }
}

pub fn start(app: tauri::AppHandle) {
    std::thread::Builder::new().name("lirio-actualizar-bots".into()).spawn(move || {
        std::thread::sleep(FIRST_CHECK);
        let mut next_catalog = Instant::now();
        loop {
            if Instant::now() >= next_catalog {
                DEFERRED.store(false, Ordering::Relaxed);
                check(&app);
                next_catalog = Instant::now() + if DEFERRED.load(Ordering::Relaxed) { RETRY_BUSY } else { EVERY };
            }
            restart_check(&app);
            std::thread::sleep(TICK);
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
    fn restarts_only_when_the_running_version_is_old() {
        let t = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000);
        let later = t + Duration::from_secs(600);
        // Lirio lo vio arrancar con 0.6.1 y ahora el código es 0.6.2: reiniciar
        assert_eq!(outdated(Some(&(42, "0.6.1".into())), 42, "0.6.2", Some(later), Some(t)).as_deref(), Some("0.6.1"));
        assert_eq!(outdated(Some(&(42, "0.6.2".into())), 42, "0.6.2", Some(later), Some(t)), None);
        // recién arrancado por Lirio con esta versión (pid nuevo): no se vuelve a reiniciar
        assert_eq!(outdated(Some(&(0, "0.6.2".into())), 77, "0.6.2", Some(later), Some(t)), None);
        // sin saber cómo arrancó: antiguo solo si el manifiesto cambió después de arrancar
        assert_eq!(outdated(None, 42, "0.6.2", Some(later), Some(t)).as_deref(), Some("anterior"));
        assert_eq!(outdated(None, 42, "0.6.2", Some(t), Some(later)), None);
        assert_eq!(outdated(None, 42, "0.6.2", Some(t + Duration::from_secs(3)), Some(t)), None, "margen de 5 s");
        assert_eq!(outdated(None, 42, "0.6.2", None, Some(t)), None);
    }

    #[test]
    fn notes_are_not_repeated() {
        assert!(set_note("bot-prueba-notas", "Actualizado a 1.0, reiniciado", "ok"));
        assert!(!set_note("bot-prueba-notas", "Actualizado a 1.0, reiniciado", "ok"));
        assert_eq!(note("bot-prueba-notas")["tono"], "ok");
        assert!(note("otro-bot").is_null());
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
