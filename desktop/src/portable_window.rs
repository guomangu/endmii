//! Fenêtre GTK sans pont Tauri, contexte WebKit éphémère par ouverture.
#[path = "directory.rs"]
mod directory;
#[path = "fullscreen.rs"]
mod fullscreen;
use crate::{Reply, portable_server::DesktopServer};
use gtk::{gio, prelude::*};
use std::{
    cell::{Cell, RefCell},
    fs,
    os::unix::fs::PermissionsExt,
    path::Path,
};
use webkit2gtk::{
    AuthenticationRequestExt, DownloadExt, NavigationPolicyDecision, NavigationPolicyDecisionExt,
    PermissionRequestExt, PolicyDecisionExt, PolicyDecisionType, ResponsePolicyDecision,
    ResponsePolicyDecisionExt, SettingsExt, URIRequestExt, URIResponseExt, WebContext,
    WebContextExt, WebView, WebViewExt,
};

thread_local! {
    static DRIVE: RefCell<Option<(gtk::Window,DesktopServer)>> = const { RefCell::new(None) };
}

fn own_blob(url: &str, prefix: &str) -> bool {
    let Some(id) = url.strip_prefix(prefix) else {
        return false;
    };
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
}

fn navigate(view: &WebView, start: String, blobs: String) {
    view.connect_create(|_, _| None);
    view.connect_permission_request(|_, request| {
        request.deny();
        true
    });
    view.connect_authenticate(|_, request| {
        request.cancel();
        true
    });
    view.connect_decide_policy(move |_, decision, kind| {
        let allow = match kind {
            PolicyDecisionType::NavigationAction => decision
                .downcast_ref::<NavigationPolicyDecision>()
                .and_then(|d| d.navigation_action())
                .and_then(|a| a.request())
                .and_then(|r| r.uri())
                .is_some_and(|url| url.as_str() == start || own_blob(&url, &blobs)),
            PolicyDecisionType::Response => {
                let Some(response) = decision.downcast_ref::<ResponsePolicyDecision>() else {
                    decision.ignore();
                    return true;
                };
                response
                    .request()
                    .and_then(|request| request.uri())
                    .is_some_and(|url| {
                        url.as_str() == start
                            || (!response.is_main_frame_main_resource()
                                && own_blob(&url, &blobs)
                                && response.response().and_then(|r| r.mime_type()).as_deref()
                                    == Some("application/pdf"))
                    })
            }
            _ => false,
        };
        if !allow {
            decision.ignore();
        }
        !allow
    });
}

fn safe_name(name: &str) -> &str {
    if name.trim().is_empty()
        || name.starts_with('.')
        || name.contains(['/', '\\'])
        || name
            .chars()
            .any(|c| c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
    {
        "Téléchargement GUUU"
    } else {
        name
    }
}

fn new_target(path: &Path) -> bool {
    path.is_absolute()
        && path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|name| safe_name(name) == name)
        && path
            .parent()
            .is_some_and(|p| p.is_dir() && p.canonicalize().is_ok_and(|dir| dir == p))
        && !path.is_symlink()
        && path.try_exists().is_ok_and(|exists| !exists)
}

fn warn(parent: &gtk::Window) {
    let dialog = gtk::MessageDialog::new(
        Some(parent),
        gtk::DialogFlags::MODAL | gtk::DialogFlags::DESTROY_WITH_PARENT,
        gtk::MessageType::Error,
        gtk::ButtonsType::Close,
        "Enregistrement impossible. Choisissez un nom disponible dans un dossier local accessible.",
    );
    dialog.connect_response(|d, _| d.close());
    dialog.show();
}

fn downloads(context: &WebContext, window: &gtk::Window, blobs: String) {
    let owner = window.downgrade();
    context.connect_download_started(move |_, download| {
        if !download
            .request()
            .and_then(|r| r.uri())
            .is_some_and(|url| own_blob(&url, &blobs))
        {
            download.cancel();
            return;
        }
        let owner = owner.clone();
        download.connect_decide_destination(move |download, suggested| {
            let Some(parent) = owner.upgrade() else {
                download.cancel();
                return true;
            };
            let picker = gtk::FileChooserNative::new(
                Some("Enregistrer une copie en clair"),
                Some(&parent),
                gtk::FileChooserAction::Save,
                Some("Enregistrer"),
                Some("Annuler"),
            );
            picker.set_local_only(true);
            picker.set_current_name(safe_name(suggested));
            if picker.run() != gtk::ResponseType::Accept || !parent.is_visible() {
                download.cancel();
                return true;
            }
            let Some(target) = picker.filename().filter(|p| new_target(p)) else {
                download.cancel();
                warn(&parent);
                return true;
            };
            // WebKit écrit uniquement dans un répertoire temporaire privé.
            // Le lien final est atomique et échoue si une cible est apparue.
            let Ok(tmp) = tempfile::Builder::new()
                .permissions(fs::Permissions::from_mode(0o700))
                .prefix(".guuu-")
                .tempdir_in(target.parent().unwrap())
            else {
                download.cancel();
                warn(&parent);
                return true;
            };
            let path = tmp.path().join("content");
            let destination = gio::File::for_path(&path).uri();
            let failed = std::rc::Rc::new(Cell::new(false));
            let flag = failed.clone();
            download.connect_failed(move |_, _| flag.set(true));
            let owner = owner.clone();
            download.connect_finished(move |_| {
                if let Some(parent) = owner.upgrade().filter(|p| p.is_visible())
                    && (failed.get()
                        || !new_target(&target)
                        || fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).is_err()
                        || fs::hard_link(&path, &target).is_err())
                {
                    warn(&parent);
                }
                let _ = &tmp;
            });
            download.set_allow_overwrite(false);
            download.set_destination(&destination);
            true
        });
    });
}

/// Independent GTK process. No Tauri profile or link data enters this window.
pub fn standalone(paste: bool) -> Reply<()> {
    gtk::init().map_err(|_| "Affichage indisponible.")?;
    // A session-bus activation carries only the request to present the
    // window or its empty paste form. Never forward argv or clipboard bytes.
    let app = gio::Application::new(Some("app.guuu.Drive"), gio::ApplicationFlags::empty());
    let action = gio::SimpleAction::new("paste", None);
    action.connect_activate(|_, _| present(true));
    app.add_action(&action);
    app.connect_activate(|_| present(false));
    if app.register(None::<&gio::Cancellable>).is_ok() && app.is_remote() {
        if paste {
            app.activate_action("paste", None);
        } else {
            app.activate();
        }
        if let Some(bus) = app.dbus_connection() {
            bus.flush_sync(None::<&gio::Cancellable>)
                .map_err(|_| "Activation du Drive impossible.")?;
        }
        return Ok(());
    }
    open_drive(paste)?;
    DRIVE
        .with(|state| {
            if let Some((window, _)) = state.borrow().as_ref() {
                window.connect_destroy(|_| gtk::main_quit());
                true
            } else {
                false
            }
        })
        .then(gtk::main)
        .ok_or_else(|| "Fenêtre indisponible.".into())
}

fn present(paste: bool) {
    DRIVE.with(|state| {
        if let Some((window, server)) = state.borrow().as_ref() {
            window.present();
            if paste
                && let Some(view) = window
                    .child()
                    .and_then(|child| child.downcast::<WebView>().ok())
                && view.uri().as_deref() == Some(server.url())
            {
                view.evaluate_javascript(
                    "window.guuuOpenPaste?.() ?? (window.guuuPasteOnStart=true)",
                    None,
                    None,
                    None::<&gio::Cancellable>,
                    |_| {},
                );
            }
        }
    })
}

pub fn open() -> Reply<()> {
    open_drive(false)
}

fn open_drive(paste: bool) -> Reply<()> {
    if let Some(window) =
        DRIVE.with(|state| state.borrow().as_ref().map(|(window, _)| window.clone()))
    {
        window.present();
        return Ok(());
    }
    let server = DesktopServer::start().map_err(|_| "Ouverture du Drive impossible.")?;
    let start = server.url().to_owned();
    let blobs = format!(
        "blob:{}",
        start
            .strip_suffix("portable/")
            .ok_or("Adresse locale incorrecte.")?
    );
    let window = gtk::Window::new(gtk::WindowType::Toplevel);
    window.set_title("GUUU · Mon Drive");
    window.set_default_size(1120, 760);
    window.connect_key_press_event(|window, event| {
        if event.state().contains(gtk::gdk::ModifierType::CONTROL_MASK)
            && event.keyval() == gtk::gdk::keys::constants::w
        {
            window.close();
            gtk::glib::Propagation::Stop
        } else {
            gtk::glib::Propagation::Proceed
        }
    });
    let context = WebContext::new_ephemeral();
    let view = WebView::with_context(&context);
    let settings = WebViewExt::settings(&view).ok_or("WebKitGTK indisponible.")?;
    identify_drive(&settings);
    settings.set_enable_developer_extras(false);
    settings.set_javascript_can_open_windows_automatically(false);
    settings.set_allow_file_access_from_file_urls(false);
    settings.set_allow_universal_access_from_file_urls(false);
    settings.set_enable_fullscreen(true);
    settings.set_media_playback_requires_user_gesture(false);
    navigate(&view, start.clone(), blobs.clone());
    if paste {
        use webkit2gtk::{
            UserContentInjectedFrames, UserContentManagerExt, UserScript, UserScriptInjectionTime,
        };
        if let Some(manager) = view.user_content_manager() {
            manager.add_script(&UserScript::new(
                "window.guuuPasteOnStart=true",
                UserContentInjectedFrames::TopFrame,
                UserScriptInjectionTime::Start,
                &[],
                &[],
            ));
        }
    }
    crate::journal::attach(&view, &start);
    crate::keyring::attach(&view, &start);
    directory::attach(&window, &view, &start);
    fullscreen::attach(&window, &view, &start);
    crate::local_state::attach(&view, &start);
    crate::cast::attach(&view, &start);
    downloads(&context, &window, blobs);
    window.add(&view);
    window.connect_destroy(|_| {
        DRIVE.with(|state| {
            state.borrow_mut().take();
        })
    });
    DRIVE.with(|state| *state.borrow_mut() = Some((window.clone(), server)));
    window.show_all();
    view.load_uri(&start);
    Ok(())
}

// Keep WebKit compatibility tokens and identify this Drive client for
// metadata services that require a meaningful application User-Agent.
fn identify_drive(settings: &webkit2gtk::Settings) {
    let base = settings.user_agent().unwrap_or_default();
    settings.set_user_agent(Some(&format!(
        "{base} Endmii/0.1.0 (https://github.com/guomangu/endmii)"
    )));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_blob_origin_and_no_path_in_suggestion() {
        let prefix = "blob:http://127.0.0.1:1234/";
        let id = "e943cc10-2ae8-45e8-b93e-88039dafabf4";
        assert!(own_blob(&format!("{prefix}{id}"), prefix));
        assert!(!own_blob(
            &format!("blob:https://example.invalid/{id}"),
            prefix
        ));
        assert!(!own_blob(&format!("{prefix}{id}#fragment"), prefix));
        for unsafe_name in ["../secret", ".profile", "x/y", "x\\y", "a\nb"] {
            assert_ne!(safe_name(unsafe_name), unsafe_name);
        }
        assert_eq!(safe_name("Été.pdf"), "Été.pdf");
    }
    #[test]
    fn rejects_existing_targets_and_directory_links() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("test");
        assert!(new_target(&path));
        fs::write(&path, "keep").unwrap();
        assert!(!new_target(&path));
        std::os::unix::fs::symlink(root.path(), root.path().join("link")).unwrap();
        assert!(!new_target(&root.path().join("link/new")));
    }
    #[test]
    #[ignore = "Nécessite Xvfb et un bus de session isolé"]
    fn private_webkit_login() {
        gtk::init().unwrap();
        let server = DesktopServer::start().unwrap();
        let start = server.url().to_owned();
        let context = WebContext::new_ephemeral();
        let view = WebView::with_context(&context);
        let blobs = format!("blob:{}", start.strip_suffix("portable/").unwrap());
        navigate(&view, start.clone(), blobs.clone());
        crate::journal::attach(&view, &start);
        crate::keyring::attach(&view, &start);
        let downloaded = std::rc::Rc::new(Cell::new(false));
        let flag = downloaded.clone();
        context.connect_download_started(move |_, download| {
            flag.set(
                download
                    .request()
                    .and_then(|r| r.uri())
                    .is_some_and(|url| own_blob(&url, &blobs)),
            );
            download.cancel();
        });
        let result = std::rc::Rc::new(Cell::new(false));
        let flag = result.clone();
        view.connect_load_changed(move |view, event| {
            if event != webkit2gtk::LoadEvent::Finished {
                return;
            }
            let flag = flag.clone();
            view.evaluate_javascript(
                r#"
                if (!isSecureContext || !document.querySelector('#login #url') ||
                    ['__TAURI_INTERNALS__','__TAURI__','ipc'].some(k=>k in window))
                    throw Error('isolation');
                if(typeof window.guuuFullscreen!=='function' || typeof window.guuuFullscreenActive!=='boolean')
                    throw Error('plein écran');
                let rejected=false;
                try{window.guuuFullscreen('true')}catch{rejected=true}
                if(!rejected) throw Error('argument plein écran');
                window.guuuFullscreen(false);
                document.title='test-journal';
                import(new URL('./native-journal.js',location.href).href).then(async({nativeAvailable})=>{
                    if(!nativeAvailable('https://abc.s3.us-east-1.idrivee2.com') || window.takeGuuuJournal)
                        throw Error('journal');
                    // WebKit can signal Finished before the module graph has run.
                    // Wait for consumption without importing app.js on its behalf.
                    while(typeof window.takeGuuuKeyring==='function')
                        await new Promise(resolve=>setTimeout(resolve,50));
                    document.title='test-trousseau';
                    if(window.takeGuuuKeyring || typeof window.guuuKeyringReturn!=='function')
                        throw Error('trousseau');
                    document.title='test-consentement';
                    const remember=document.querySelector('#remember-direct');
                    const automatic=document.querySelector('#auto-direct');
                    if(!remember || !automatic || remember.checked || automatic.checked || !automatic.disabled)
                        throw Error('consentement');
                    remember.click();
                    document.title='test-disponibilite';
                    const ready=setInterval(()=>{
                      if(document.querySelector('#reason-direct').textContent) return;
                      clearInterval(ready);
                      if(!remember.checked || !automatic.disabled || automatic.checked ||
                         !document.querySelector('#auto-direct-help').textContent.includes('Après vérification'))
                          throw Error('validation préalable');
                      remember.click();
                      if(remember.checked || !automatic.disabled || automatic.checked) throw Error('retrait');
                      document.title='test-telechargement';
                      const a=document.createElement('a');
                      a.href=URL.createObjectURL(new Blob(['test']));
                      a.download='test.txt'; document.body.append(a); a.click();
                    },50);
                });
                true
            "#,
                None,
                None,
                None::<&gio::Cancellable>,
                move |value| flag.set(value.is_ok()),
            );
        });
        let window = gtk::Window::new(gtk::WindowType::Toplevel);
        fullscreen::attach(&window, &view, &start);
        window.add(&view);
        window.show_all();
        view.load_uri(&start);
        let pump = |ms, until: &dyn Fn() -> bool| {
            let begin = std::time::Instant::now();
            while !until() && begin.elapsed() < std::time::Duration::from_millis(ms) {
                gtk::main_iteration_do(false);
                std::thread::sleep(std::time::Duration::from_millis(2));
            }
        };
        pump(15000, &|| result.get() && downloaded.get());
        assert!(result.get(), "connexion et isolation WebKit");
        assert!(
            downloaded.get(),
            "étape WebKit inachevée : {:?}",
            view.title()
        );
        view.load_uri("data:text/html,blocked");
        pump(500, &|| false);
        assert_eq!(view.uri().as_deref(), Some(start.as_str()));
        window.close();
    }

    #[test]
    #[ignore = "Nécessite Xvfb et un bus de session isolé"]
    fn private_webkit_media_center() {
        gtk::init().unwrap();
        let server = DesktopServer::start().unwrap();
        let root = server.url().to_owned();
        let tmp = tempfile::tempdir().unwrap();
        let directory = tmp.path().join("media");
        let view = WebView::with_context(&WebContext::new_ephemeral());
        let window = gtk::Window::new(gtk::WindowType::Toplevel);
        navigate(
            &view,
            root.clone(),
            format!("blob:{}", root.strip_suffix("portable/").unwrap()),
        );
        crate::local_state::attach_in(&view, &root, directory.clone());
        identify_drive(&WebViewExt::settings(&view).unwrap());
        window.add(&view);
        window.show_all();
        view.connect_load_changed(move |view,event|{
            if event!=webkit2gtk::LoadEvent::Finished { return }
            view.evaluate_javascript(r#"
              (async()=>{
                document.title='catalog-import';
                const {identifiedClient}=await import(new URL('./catalog-specialists.js',location.href).href);
                if(!identifiedClient()) throw Error('missing client identification');
                const {mount}=await import(new URL('./catalog-ui.js',location.href).href);
                const {createCatalog}=await import(new URL('./catalog-store.js',location.href).href);
                const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
                const identity={profileId:'a'.repeat(64),origin:'localhost',prefix:'test'};
                const entries=['Horizon.S02E02.mkv','Horizon.S02E01.mkv','Horizon.fr.srt'].map((name,i)=>({name,id:String(i),parent:''}));
                const index=new Map(entries.map(row=>[row.id,row]));
                const session={access:'owner',signal:new AbortController().signal,entries,hasEntry:id=>index.has(id)};
                session.openMediaCatalog=()=>createCatalog(session,key,identity,null);
                const host=document.getElementById('catalog-home');
                document.body.append(host,document.getElementById('catalog-progress'));
                host.hidden=false;
                document.title='catalog-mount';
                const ui=mount(session,{index:()=>index,report:e=>{document.title='catalog-error-'+e?.message+'-'+e?.stack?.slice(0,200)}});
                await ui.load();
                document.title='catalog-start';
                await ui.start(null);
                if(!host.querySelector('.mc-card')?.textContent.includes('Horizon')) throw Error('card-'+document.getElementById('catalog-progress').textContent);
                host.querySelector('.mc-card').click();
                if(!host.textContent.includes('Saison 2')) throw Error('season');
                ui.close();
                document.title='catalog-reload';
                const reopened=await session.openMediaCatalog();
                const data=await reopened.load();
                if(data.rows.length!==2||data.rows.some(r=>r.title!=='Horizon')) throw Error('restore');
                reopened.close();
                document.title='catalog-absolute';
                const folder={id:'pack',folder:true,name:'[Refrain] Hunter x Hunter (2011) (01-148) VF VOSTFR [1080p]',parent:''};
                const pack=[folder,...Array.from({length:10},(_,i)=>({id:'h'+i,parent:folder.id,
                  name:'[Refrain] Hunter x Hunter (2011) - '+String(i+1).padStart(2,'0')+' VF VOSTFR [1080p].mkv'}))];
                entries.push(...pack);
                for(const row of pack) index.set(row.id,row);
                const next=mount(session,{index:()=>index,report:e=>{document.title='failed-pack-'+e?.message}});
                await next.load();
                await next.start(null);
                // A scrolled shelf stays stable until the reader accepts the new cards.
                const update=[...host.querySelectorAll('button')].find(b=>!b.hidden&&b.textContent==='Afficher les nouveautés');
                update?.click();
                const cards=[...host.querySelectorAll('.mc-card')];
                const series=cards.find(card=>card.textContent.includes('Hunter x Hunter'));
                if(!series) throw Error('missing-series-'+cards.map(c=>c.textContent).join('|').slice(0,200));
                series.click();
                if(!host.textContent.includes('Numérotation absolue · 10 source')) throw Error('positions');
                next.close();
                const verify=await session.openMediaCatalog();
                const positions=(await verify.load()).rows.filter(row=>row.parent===folder.id);
                if(positions.length!==10||new Set(positions.map(r=>r.group)).size!==1||
                   positions.map(r=>r.absolute).sort((a,b)=>a-b).join(',')!=='1,2,3,4,5,6,7,8,9,10') throw Error('pack-restore');
                verify.close();
                const {nativeLedger}=await import(new URL('./catalog-native-ledger.js',location.href).href);
                const empty=()=>({generation:0,starts:[],families:{},tasks:{}});
                const write=s=>({write:true,count:++s.generation});
                await Promise.all([nativeLedger(empty)(write),nativeLedger(empty)(write)]);
                if((await nativeLedger(empty)(s=>({count:s.generation}))).count!==2) throw Error('ledger');
                document.title='catalog-ok';
              })().catch(e=>{document.title='failed-'+document.title+'-'+e.message});
              true
            "#,None,None,None::<&gio::Cancellable>,|result|{assert!(result.is_ok())});
        });
        view.load_uri(&root);
        let begin = std::time::Instant::now();
        while begin.elapsed().as_secs() < 30 {
            gtk::main_iteration_do(false);
            if view
                .title()
                .is_some_and(|s| s == "catalog-ok" || s.starts_with("failed-"))
            {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        let title = view.title();
        window.close();
        assert_eq!(title.as_deref(), Some("catalog-ok"));
        assert!(!directory.join("state.json").exists());
        assert!(fs::read_dir(&directory).unwrap().count() >= 3);
        for entry in fs::read_dir(directory).unwrap() {
            let bytes = fs::read(entry.unwrap().path()).unwrap();
            assert!(!bytes.windows(7).any(|w| w == b"Horizon"));
        }
    }

    #[test]
    #[ignore = "Accès réel explicite à MusicBrainz, affichage GTK isolé"]
    fn private_webkit_musicbrainz_live() {
        let script = if std::env::var("ENDMII_MB_EDITION_ONLY").as_deref() == Ok("1") {
            concat!(
                "window.endmiiEditionOnly=true;",
                include_str!("musicbrainz_live.js")
            )
        } else {
            include_str!("musicbrainz_live.js")
        };
        live_service("ENDMII_LIVE_MUSICBRAINZ", script);
    }

    #[test]
    #[ignore = "Accès réel explicite à Cover Art Archive, affichage GTK isolé"]
    fn private_webkit_cover_live() {
        live_service("ENDMII_LIVE_COVER", include_str!("cover_live.js"));
    }

    fn live_service(flag: &str, script: &'static str) {
        if std::env::var(flag).as_deref() != Ok("1") {
            eprintln!("Contrôle réseau désactivé");
            return;
        }
        gtk::init().unwrap();
        let server = DesktopServer::start().unwrap();
        let root = server.url().to_owned();
        let tmp = tempfile::tempdir().unwrap();
        let directory = tmp.path().join("media");
        let view = WebView::with_context(&WebContext::new_ephemeral());
        let window = gtk::Window::new(gtk::WindowType::Toplevel);
        navigate(
            &view,
            root.clone(),
            format!("blob:{}", root.strip_suffix("portable/").unwrap()),
        );
        crate::local_state::attach_in(&view, &root, directory.clone());
        identify_drive(&WebViewExt::settings(&view).unwrap());
        window.add(&view);
        window.show_all();
        view.connect_load_changed(move |view, event| {
            if event != webkit2gtk::LoadEvent::Finished {
                return;
            }
            view.evaluate_javascript(script, None, None, None::<&gio::Cancellable>, |result| {
                assert!(result.is_ok())
            });
        });
        view.load_uri(&root);
        let begin = std::time::Instant::now();
        while begin.elapsed().as_secs() < 40 {
            gtk::main_iteration_do(false);
            if view.title().is_some_and(|s| s.starts_with("live-")) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        let title = view.title().unwrap_or_default();
        window.close();
        eprintln!("{title}");
        assert!(title.starts_with("live-ok "));
    }

    #[test]
    #[ignore = "Nécessite GTK et un gestionnaire de fenêtres isolé avec plein écran"]
    fn private_webkit_fullscreen() {
        gtk::init().unwrap();
        let server = DesktopServer::start().unwrap();
        let start = server.url().to_owned();
        let view = WebView::with_context(&WebContext::new_ephemeral());
        let window = gtk::Window::new(gtk::WindowType::Toplevel);
        navigate(
            &view,
            start.clone(),
            format!("blob:{}", start.strip_suffix("portable/").unwrap()),
        );
        fullscreen::attach(&window, &view, &start);
        window.add(&view);
        window.show_all();
        let ready = std::rc::Rc::new(Cell::new(false));
        let flag = ready.clone();
        view.connect_load_changed(move |_, event| {
            flag.set(event == webkit2gtk::LoadEvent::Finished)
        });
        view.load_uri(&start);
        let wait = |until: &dyn Fn() -> bool| {
            let begin = std::time::Instant::now();
            while !until() && begin.elapsed().as_secs() < 12 {
                gtk::main_iteration_do(false);
                std::thread::sleep(std::time::Duration::from_millis(2));
            }
            assert!(until(), "État GTK non confirmé : {:?}", view.title());
        };
        wait(&|| ready.get());
        let run = |script: &str| {
            view.evaluate_javascript(script, None, None, None::<&gio::Cancellable>, |result| {
                let _ = result;
            })
        };
        run(r#"
          if(document.fullscreenEnabled) throw Error();
          window.addEventListener('guuu-fullscreen',e=>{
            if(e.detail===guuuFullscreenActive) document.title='GTK-'+String(e.detail)
          });
          guuuFullscreen(true);
        "#);
        let matches = |state: bool| {
            window
                .window()
                .unwrap()
                .state()
                .contains(gtk::gdk::WindowState::FULLSCREEN)
                == state
                && view.title().as_deref() == Some(if state { "GTK-true" } else { "GTK-false" })
        };
        wait(&|| matches(true));
        run("guuuFullscreen(false)");
        wait(&|| matches(false));
        run("guuuFullscreen(true)");
        wait(&|| matches(true));
        window.unfullscreen();
        wait(&|| matches(false));
        window.close();
    }
}
