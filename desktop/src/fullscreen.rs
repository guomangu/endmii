//! Native fullscreen for the local Drive. Do not expose a generic GTK command channel.
use gtk::{gio, glib, prelude::*};
use javascriptcore::ValueExt;
use webkit2gtk::{
    LoadEvent, SettingsExt, UserContentInjectedFrames, UserContentManagerExt, UserScript,
    UserScriptInjectionTime, WebView, WebViewExt,
};

fn request(uri: Option<&str>, root: &str, cap: &str, data: &str) -> Option<bool> {
    if uri != Some(root) {
        return None;
    }
    match data.strip_prefix(cap)? {
        ":true" => Some(true),
        ":false" => Some(false),
        _ => None,
    }
}

fn active(window: &gtk::Window) -> bool {
    window
        .window()
        .is_some_and(|w| w.state().contains(gtk::gdk::WindowState::FULLSCREEN))
}

fn notify(view: &WebView, root: &str, cap: &str, state: bool) {
    if view.uri().as_deref() != Some(root) {
        return;
    }
    view.evaluate_javascript(
        &format!("window.guuuFullscreenState?.('{cap}',{state})"),
        None,
        None,
        None::<&gio::Cancellable>,
        |_| {},
    );
}

pub(super) fn attach(window: &gtk::Window, view: &WebView, root: &str) {
    let Some(manager) = view.user_content_manager() else {
        return;
    };
    let mut random = [0u8; 32];
    if getrandom::fill(&mut random).is_err() {
        return;
    }
    let cap = hex::encode(random);
    let source = include_str!("fullscreen.js")
        .replace("__CAP__", &cap)
        .replace("__ROOT__", root);
    let expected = root.to_owned();
    let token = cap.clone();
    let owner = window.downgrade();
    let browser = view.downgrade();
    manager.connect_script_message_received(Some("guuuFullscreen"), move |_, message| {
        let (Some(window), Some(view)) = (owner.upgrade(), browser.upgrade()) else {
            return;
        };
        let Some(value) = message.js_value().filter(|v| v.is_string()) else {
            return;
        };
        match request(view.uri().as_deref(), &expected, &token, &value.to_str()) {
            Some(true) => window.fullscreen(),
            Some(false) => window.unfullscreen(),
            None => {}
        }
    });
    if !manager.register_script_message_handler("guuuFullscreen") {
        return;
    }
    if let Some(settings) = WebViewExt::settings(view) {
        settings.set_enable_fullscreen(false)
    }
    manager.add_script(&UserScript::new(
        &source,
        UserContentInjectedFrames::TopFrame,
        UserScriptInjectionTime::Start,
        &[],
        &[],
    ));
    let browser = view.downgrade();
    let token = cap.clone();
    let expected = root.to_owned();
    window.connect_window_state_event(move |_, event| {
        let fullscreen = gtk::gdk::WindowState::FULLSCREEN;
        if event.changed_mask().contains(fullscreen) {
            if let Some(view) = browser.upgrade() {
                notify(
                    &view,
                    &expected,
                    &token,
                    event.new_window_state().contains(fullscreen),
                );
            }
        }
        glib::Propagation::Proceed
    });
    window.connect_key_press_event(|window, event| {
        if event.keyval() == gtk::gdk::keys::constants::Escape && active(window) {
            window.unfullscreen();
            glib::Propagation::Stop
        } else {
            glib::Propagation::Proceed
        }
    });
    let owner = window.downgrade();
    let expected = root.to_owned();
    view.connect_load_changed(move |view, event| {
        let Some(window) = owner.upgrade() else {
            return;
        };
        match event {
            LoadEvent::Started => window.unfullscreen(),
            LoadEvent::Finished => notify(view, &expected, &cap, active(&window)),
            _ => {}
        }
    });
    let owner = window.downgrade();
    view.connect_web_process_terminated(move |_, _| {
        if let Some(window) = owner.upgrade() {
            window.unfullscreen()
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_document_capability_and_boolean_only() {
        let root = "http://127.0.0.1:1234/portable/";
        for (text, state) in [("token:true", true), ("token:false", false)] {
            assert_eq!(request(Some(root), root, "token", text), Some(state));
            for uri in [
                None,
                Some("http://127.0.0.1:1235/portable/"),
                Some("http://127.0.0.1:1234/portable/#a"),
            ] {
                assert_eq!(request(uri, root, "token", text), None);
            }
        }
        for text in [
            "true",
            "token:1",
            "token:true ",
            "other:true",
            "token:close",
            "token:false:true",
        ] {
            assert_eq!(request(Some(root), root, "token", text), None)
        }
    }
}
