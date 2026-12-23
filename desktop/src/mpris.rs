//! MPRIS facade for one existing cast, never a launcher. Test with:
//! dbus-run-session -- env GUUU_ISOLATED_MPRIS=1 cargo test --manifest-path desktop/Cargo.toml mpris::tests::isolated_bus -- --ignored --exact
#[cfg(test)]
use dbus::{
    Message,
    arg::{ArgType, PropMap, RefArg, Variant},
    blocking::{Connection, stdintf::org_freedesktop_dbus::RequestNameReply},
    channel::{MatchingReceiver, Sender},
    message::MatchRule,
};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering::SeqCst},
};
#[cfg(test)]
use std::time::Duration;

#[cfg(test)]
const NAME: &str = "org.mpris.MediaPlayer2.GUUU";
#[cfg(test)]
const PATH: &str = "/org/mpris/MediaPlayer2";
#[cfg(test)]
const ROOT: &str = "org.mpris.MediaPlayer2";
#[cfg(test)]
const PLAYER: &str = "org.mpris.MediaPlayer2.Player";
#[cfg(test)]
const PROPS: &str = "org.freedesktop.DBus.Properties";

#[derive(Default)]
struct State {
    paused: AtomicBool,
    available: AtomicBool,
    closed: AtomicBool,
}

#[derive(Default)]
pub struct Player(Arc<State>);

impl Player {
    #[cfg(test)]
    pub fn start(_handler: impl Fn(&str) + Send + 'static) -> Self {
        // Ordinary test suites never open a desktop session, even on Fedora.
        Self::default()
    }
    #[cfg(test)]
    fn spawn(handler: impl Fn(&str) + Send + 'static) -> Self {
        let player = Self::default();
        let state = player.0.clone();
        let _ = std::thread::Builder::new()
            .name("guuu-mpris".into())
            .spawn(move || {
                let _ = serve(&state, handler);
                state.available.store(false, SeqCst);
            });
        player
    }
    pub fn set_paused(&self, paused: bool) {
        self.0.paused.store(paused, SeqCst)
    }
    pub fn available(&self) -> bool {
        self.0.available.load(SeqCst)
    }
}

impl Drop for Player {
    fn drop(&mut self) {
        self.0.closed.store(true, SeqCst);
    }
}

#[cfg(test)]
fn serve(state: &Arc<State>, handler: impl Fn(&str) + Send + 'static) -> Result<(), dbus::Error> {
    let Ok(address) = std::env::var("DBUS_SESSION_BUS_ADDRESS") else {
        return Ok(());
    };
    if !address.starts_with("unix:") || address.contains(';') || state.closed.load(SeqCst) {
        return Ok(());
    }
    let bus = Connection::new_address(&address)?;
    // No queueing or takeover of another application's player.
    // A previous worker may still be returning from its bounded process poll.
    for attempt in 0..=2 {
        if state.closed.load(SeqCst) {
            return Ok(());
        }
        if bus.request_name(NAME, false, false, true)? == RequestNameReply::PrimaryOwner {
            break;
        }
        if attempt == 2 {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(75));
    }
    let active = state.clone();
    bus.start_receive(
        MatchRule::new_method_call().with_path(PATH),
        Box::new(move |call, bus| {
            if active.closed.load(SeqCst) {
                return false;
            }
            let reply = respond(&call, active.paused.load(SeqCst), &handler);
            let _ = bus.send(reply);
            true
        }),
    );
    state.available.store(true, SeqCst);
    let mut previous = false;
    while !state.closed.load(SeqCst) {
        let paused = state.paused.load(SeqCst);
        if paused != previous {
            previous = paused;
            let mut changed = PropMap::new();
            changed.insert("PlaybackStatus".into(), variant(status(paused).to_owned()));
            let signal = Message::new_signal(PATH, PROPS, "PropertiesChanged")
                .unwrap()
                .append3(PLAYER, changed, Vec::<String>::new());
            if bus.send(signal).is_err() {
                break;
            }
        }
        bus.process(Duration::from_millis(80))?;
    }
    Ok(())
}

#[cfg(test)]
fn variant(value: impl RefArg + 'static) -> Variant<Box<dyn RefArg>> {
    Variant(Box::new(value))
}
#[cfg(test)]
fn status(paused: bool) -> &'static str {
    if paused { "Paused" } else { "Playing" }
}

#[cfg(test)]
fn properties(interface: &str, paused: bool) -> Option<PropMap> {
    let mut props = PropMap::new();
    let mut add = |name: &str, value| {
        props.insert(name.to_string(), value);
    };
    match interface {
        ROOT => {
            add("Identity", variant("GUUU".to_owned()));
            for key in ["CanQuit", "CanRaise", "HasTrackList"] {
                add(key, variant(false))
            }
            for key in ["SupportedUriSchemes", "SupportedMimeTypes"] {
                add(key, variant(Vec::<String>::new()))
            }
        }
        PLAYER => {
            let mut metadata = PropMap::new();
            metadata.insert("xesam:title".into(), variant("GUUU".to_owned()));
            metadata.insert(
                "mpris:trackid".into(),
                variant(dbus::Path::new("/org/mpris/MediaPlayer2/Track/cast").unwrap()),
            );
            add("Metadata", variant(metadata));
            add("PlaybackStatus", variant(status(paused).to_owned()));
            for key in ["CanPlay", "CanPause", "CanControl"] {
                add(key, variant(true))
            }
            for key in ["CanGoNext", "CanGoPrevious", "CanSeek"] {
                add(key, variant(false))
            }
            for key in ["Rate", "MinimumRate", "MaximumRate", "Volume"] {
                add(key, variant(1f64))
            }
            add("Position", variant(0i64));
        }
        _ => return None,
    }
    Some(props)
}

#[cfg(test)]
fn respond(call: &Message, paused: bool, handler: &impl Fn(&str)) -> Message {
    let interface = call.interface();
    let member = call.member();
    let empty = call.iter_init().arg_type() == ArgType::Invalid;
    match (interface.as_deref(), member.as_deref()) {
        (Some(PROPS), Some("GetAll")) => {
            if let Ok(name) = call.read1::<&str>()
                && let Some(map) = properties(name, paused)
            {
                return call.method_return().append1(map);
            }
        }
        (Some(PROPS), Some("Get")) => {
            if let Ok((name, key)) = call.read2::<&str, &str>()
                && let Some(value) = properties(name, paused).and_then(|mut map| map.remove(key))
            {
                return call.method_return().append1(value);
            }
        }
        (Some("org.freedesktop.DBus.Introspectable"), Some("Introspect")) if empty => {
            return call.method_return().append1(introspection());
        }
        (Some(PLAYER), Some(command)) if empty => {
            let action = match command {
                "Play" => Some("play"),
                "Pause" => Some("pause"),
                "PlayPause" => Some("toggle"),
                "Stop" => Some("stop"),
                _ => None,
            };
            if let Some(action) = action {
                handler(action);
                return call.method_return();
            }
        }
        _ => {}
    }
    call.error(
        &"org.freedesktop.DBus.Error.NotSupported".into(),
        c"Unsupported",
    )
}

#[cfg(test)]
fn introspection() -> String {
    let mut xml = String::from(
        r#"<node>
<interface name="org.freedesktop.DBus.Introspectable"><method name="Introspect"><arg type="s" direction="out"/></method></interface>
<interface name="org.freedesktop.DBus.Properties">
<method name="Get"><arg type="s"/><arg type="s"/><arg type="v" direction="out"/></method>
<method name="GetAll"><arg type="s"/><arg type="a{sv}" direction="out"/></method>
<signal name="PropertiesChanged"><arg type="s"/><arg type="a{sv}"/><arg type="as"/></signal>
</interface>"#,
    );
    for interface in [ROOT, PLAYER] {
        xml.push_str(&format!(r#"<interface name="{interface}">"#));
        if interface == PLAYER {
            for command in ["Play", "Pause", "PlayPause", "Stop"] {
                xml.push_str(&format!(r#"<method name="{command}"/>"#));
            }
        }
        for (name, value) in properties(interface, false).unwrap() {
            xml.push_str(&format!(
                r#"<property name="{name}" type="{}" access="read"/>"#,
                value.0.signature()
            ));
        }
        xml.push_str("</interface>");
    }
    xml.push_str("</node>");
    xml
}

#[cfg(test)]
mod tests {
    use super::*;
    use dbus::blocking::stdintf::org_freedesktop_dbus::Properties;
    use std::{sync::mpsc, time::Instant};

    fn eventually(mut ready: impl FnMut() -> bool) {
        let start = Instant::now();
        while !ready() {
            assert!(start.elapsed() < Duration::from_secs(3));
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn inert_in_tests() {
        let player = Player::start(|_| panic!());
        assert!(!player.available());
        assert!(!introspection().contains("OpenUri"));
    }

    #[test]
    #[ignore = "requires explicit isolated dbus-run-session"]
    fn isolated_bus() {
        assert_eq!(std::env::var("GUUU_ISOLATED_MPRIS").as_deref(), Ok("1"));
        let address = std::env::var("DBUS_SESSION_BUS_ADDRESS").unwrap();
        assert!(address.starts_with("unix:path=/tmp/dbus-") && !address.contains(';'));
        let conn = Connection::new_address(&address).unwrap();
        let dbus = conn.with_proxy(
            "org.freedesktop.DBus",
            "/org/freedesktop/DBus",
            Duration::from_secs(1),
        );
        let present = || {
            let (owned,): (bool,) = dbus
                .method_call("org.freedesktop.DBus", "NameHasOwner", (NAME,))
                .unwrap();
            owned
        };
        assert!(!present());
        let (tx, rx) = mpsc::channel();
        let player = Player::spawn(move |action| tx.send(action.to_owned()).unwrap());
        eventually(|| player.available());
        assert!(present());
        let proxy = conn.with_proxy(NAME, PATH, Duration::from_secs(2));
        let metadata: PropMap = proxy.get(PLAYER, "Metadata").unwrap();
        assert_eq!(metadata.len(), 2);
        assert_eq!(metadata["xesam:title"].0.as_str(), Some("GUUU"));
        assert_eq!(proxy.get::<String>(ROOT, "Identity").unwrap(), "GUUU");
        assert_eq!(
            proxy.get::<String>(PLAYER, "PlaybackStatus").unwrap(),
            "Playing"
        );
        let all = proxy.get_all(PLAYER).unwrap();
        assert!(all.contains_key("CanControl"));
        assert!(
            proxy
                .method_call::<(), _, _, _>(PLAYER, "OpenUri", ("file:///ignored",))
                .is_err()
        );
        assert!(
            proxy
                .method_call::<(), _, _, _>(PLAYER, "Play", ("unexpected",))
                .is_err()
        );
        for (command, expected) in [
            ("Pause", "pause"),
            ("Play", "play"),
            ("PlayPause", "toggle"),
            ("Stop", "stop"),
        ] {
            let (): () = proxy.method_call(PLAYER, command, ()).unwrap();
            assert_eq!(rx.recv_timeout(Duration::from_secs(1)).unwrap(), expected);
            if command == "Pause" {
                player.set_paused(true);
                assert_eq!(
                    proxy.get::<String>(PLAYER, "PlaybackStatus").unwrap(),
                    "Paused"
                );
            }
        }
        drop(player);
        let (next_tx, next_rx) = mpsc::channel();
        let replacement = Player::spawn(move |action| next_tx.send(action.to_owned()).unwrap());
        eventually(|| replacement.available());
        let (): () = proxy.method_call(PLAYER, "Play", ()).unwrap();
        assert_eq!(
            next_rx.recv_timeout(Duration::from_secs(1)).unwrap(),
            "play"
        );
        drop(replacement);
        eventually(|| !present());
        assert!(
            proxy
                .method_call::<(), _, _, _>(PLAYER, "Play", ())
                .is_err()
        );
    }
}
