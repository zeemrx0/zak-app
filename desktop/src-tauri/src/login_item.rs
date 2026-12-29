//! The session login list also contains items added through System Settings or System Events.
use std::{
    ffi::{c_void, CStr},
    path::{Path, PathBuf},
    ptr,
};

type CFRef = *const c_void;
const NO_USER_INTERACTION: u32 = 1 << 0;
const DO_NOT_MOUNT_VOLUMES: u32 = 1 << 1;

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFBundleGetMainBundle() -> CFRef;
    fn CFBundleCopyBundleURL(bundle: CFRef) -> CFRef;
    fn CFURLGetFileSystemRepresentation(
        url: CFRef,
        resolve: u8,
        buffer: *mut u8,
        max_len: isize,
    ) -> u8;
    fn CFArrayGetCount(array: CFRef) -> isize;
    fn CFArrayGetValueAtIndex(array: CFRef, index: isize) -> CFRef;
    fn CFRelease(value: CFRef);
    fn CFRunLoopGetMain() -> CFRef;
    fn CFRunLoopGetCurrent() -> CFRef;
    static kCFRunLoopCommonModes: CFRef;
}

#[link(name = "CoreServices", kind = "framework")]
extern "C" {
    static kLSSharedFileListSessionLoginItems: CFRef;
    static kLSSharedFileListItemBeforeFirst: CFRef;
    fn LSSharedFileListAddObserver(
        list: CFRef,
        runloop: CFRef,
        mode: CFRef,
        callback: extern "C" fn(CFRef, *mut c_void),
        context: *mut c_void,
    );
    fn LSSharedFileListRemoveObserver(
        list: CFRef,
        runloop: CFRef,
        mode: CFRef,
        callback: extern "C" fn(CFRef, *mut c_void),
        context: *mut c_void,
    );
    fn LSSharedFileListCreate(allocator: CFRef, list_type: CFRef, options: CFRef) -> CFRef;
    fn LSSharedFileListCopySnapshot(list: CFRef, seed: *mut u32) -> CFRef;
    fn LSSharedFileListItemCopyResolvedURL(item: CFRef, flags: u32, error: *mut CFRef) -> CFRef;
    fn LSSharedFileListInsertItemURL(
        list: CFRef,
        after: CFRef,
        name: CFRef,
        icon: CFRef,
        url: CFRef,
        set: CFRef,
        clear: CFRef,
    ) -> CFRef;
    fn LSSharedFileListItemRemove(list: CFRef, item: CFRef) -> i32;
}

struct Owned(CFRef);
impl Owned {
    fn new(value: CFRef, message: &str) -> Result<Self, String> {
        if value.is_null() {
            Err(message.into())
        } else {
            Ok(Self(value))
        }
    }
}
impl Drop for Owned {
    fn drop(&mut self) {
        unsafe { CFRelease(self.0) }
    }
}

fn url_path(url: CFRef) -> Option<PathBuf> {
    let mut bytes = [0_u8; 4096];
    if unsafe {
        CFURLGetFileSystemRepresentation(url, 1, bytes.as_mut_ptr(), bytes.len() as isize) == 0
    } {
        return None;
    }
    use std::os::unix::ffi::OsStrExt;
    let path = Path::new(std::ffi::OsStr::from_bytes(
        unsafe { CStr::from_ptr(bytes.as_ptr().cast()) }.to_bytes(),
    ));
    Some(path.canonicalize().unwrap_or_else(|_| path.to_path_buf()))
}

fn matching_path(candidate: Option<PathBuf>, bundle: &Path) -> bool {
    candidate.as_deref() == Some(bundle)
}

struct LoginItems {
    list: Owned,
    bundle_url: Owned,
    bundle_path: PathBuf,
}
impl LoginItems {
    fn open() -> Result<Self, String> {
        unsafe {
            let bundle = CFBundleGetMainBundle();
            if bundle.is_null() {
                return Err("Cannot find the running app bundle.".into());
            }
            let bundle_url = Owned::new(
                CFBundleCopyBundleURL(bundle),
                "Cannot find the running app bundle URL.",
            )?;
            let bundle_path =
                url_path(bundle_url.0).ok_or("Cannot resolve the running app bundle path.")?;
            if bundle_path.extension().and_then(|s| s.to_str()) != Some("app") {
                return Err("Open at Login requires running zAgentKit from an app bundle.".into());
            }
            let list = Owned::new(
                LSSharedFileListCreate(
                    ptr::null(),
                    kLSSharedFileListSessionLoginItems,
                    ptr::null(),
                ),
                "Cannot access macOS login items.",
            )?;
            Ok(Self {
                list,
                bundle_url,
                bundle_path,
            })
        }
    }

    fn with_matches<T>(
        &self,
        f: impl FnOnce(CFRef, &[CFRef]) -> Result<T, String>,
    ) -> Result<T, String> {
        unsafe {
            let snapshot = Owned::new(
                LSSharedFileListCopySnapshot(self.list.0, ptr::null_mut()),
                "Cannot read macOS login items.",
            )?;
            let mut matches = Vec::new();
            for i in 0..CFArrayGetCount(snapshot.0) {
                let item = CFArrayGetValueAtIndex(snapshot.0, i);
                let url = LSSharedFileListItemCopyResolvedURL(
                    item,
                    NO_USER_INTERACTION | DO_NOT_MOUNT_VOLUMES,
                    ptr::null_mut(),
                );
                if !url.is_null() {
                    let url = Owned(url);
                    if matching_path(url_path(url.0), &self.bundle_path) {
                        matches.push(item);
                    }
                }
            }
            f(self.list.0, &matches)
        }
    }

    fn enabled(&self) -> Result<bool, String> {
        self.with_matches(|_, matches| Ok(!matches.is_empty()))
    }

    fn toggle(&self) -> Result<bool, String> {
        self.with_matches(|list, matches| unsafe {
            if matches.is_empty() {
                let item = LSSharedFileListInsertItemURL(
                    list,
                    kLSSharedFileListItemBeforeFirst,
                    ptr::null(),
                    ptr::null(),
                    self.bundle_url.0,
                    ptr::null(),
                    ptr::null(),
                );
                let _item = Owned::new(item, "macOS could not add zAgentKit to login items.")?;
            } else {
                for &item in matches {
                    let status = LSSharedFileListItemRemove(list, item);
                    if status != 0 {
                        return Err(format!(
                            "macOS could not remove zAgentKit from login items (error {status})."
                        ));
                    }
                }
            }
            Ok(matches.is_empty())
        })
    }
}

pub fn enabled() -> Result<bool, String> {
    LoginItems::open()?.enabled()
}
pub fn toggle() -> Result<bool, String> {
    LoginItems::open()?.toggle()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn matches_only_the_running_bundle_path() {
        let bundle = Path::new("/Applications/zAgentKit.app");
        assert!(matching_path(Some(bundle.to_path_buf()), bundle));
        assert!(!matching_path(
            Some(PathBuf::from("/tmp/zAgentKit.app")),
            bundle
        ));
        assert!(!matching_path(None, bundle));
    }
}

// Registered and removed on the main thread, so the callback context cannot outlive its observer.
struct Observer {
    list: Owned,
    runloop: CFRef,
    context: *mut tauri::AppHandle,
}

extern "C" fn login_items_changed(_: CFRef, context: *mut c_void) {
    let app = unsafe { &*context.cast::<tauri::AppHandle>() };
    crate::profile_menu::refresh_login_item(app);
}

impl Drop for Observer {
    fn drop(&mut self) {
        unsafe {
            LSSharedFileListRemoveObserver(
                self.list.0,
                self.runloop,
                kCFRunLoopCommonModes,
                login_items_changed,
                self.context.cast(),
            );
            drop(Box::from_raw(self.context));
        }
    }
}

thread_local! {
    static OBSERVER: std::cell::RefCell<Option<Observer>> = const { std::cell::RefCell::new(None) };
}

pub fn observe(app: &tauri::AppHandle) -> Result<(), String> {
    unsafe {
        let runloop = CFRunLoopGetMain();
        if runloop.is_null() || CFRunLoopGetCurrent() != runloop {
            return Err("Cannot observe login items outside the main thread.".into());
        }
        let list = Owned::new(
            LSSharedFileListCreate(ptr::null(), kLSSharedFileListSessionLoginItems, ptr::null()),
            "Cannot observe macOS login items.",
        )?;
        let context = Box::into_raw(Box::new(app.clone()));
        LSSharedFileListAddObserver(
            list.0,
            runloop,
            kCFRunLoopCommonModes,
            login_items_changed,
            context.cast(),
        );
        OBSERVER.with(|slot| {
            *slot.borrow_mut() = Some(Observer {
                list,
                runloop,
                context,
            })
        });
        Ok(())
    }
}

// This must run while AppKit is still handling the initial open-application event.
pub fn launched_at_login() -> bool {
    use objc2::{msg_send, runtime::AnyObject};
    use objc2_foundation::NSAppleEventManager;

    let Some(event) = NSAppleEventManager::sharedAppleEventManager().currentAppleEvent() else {
        return false;
    };
    unsafe {
        let event_id: u32 = msg_send![&*event, eventID];
        let property: *mut AnyObject =
            msg_send![&*event, paramDescriptorForKeyword: u32::from_be_bytes(*b"prdt")];
        let origin = (!property.is_null()).then(|| {
            let value: u32 = msg_send![property, enumCodeValue];
            value
        });
        is_login_launch(event_id, origin)
    }
}

fn is_login_launch(event_id: u32, origin: Option<u32>) -> bool {
    event_id == u32::from_be_bytes(*b"oapp") && origin == Some(u32::from_be_bytes(*b"lgit"))
}

#[cfg(test)]
mod launch_tests {
    use super::*;
    #[test]
    fn detects_only_the_login_open_application_event() {
        let open = u32::from_be_bytes(*b"oapp");
        let login = Some(u32::from_be_bytes(*b"lgit"));
        assert!(is_login_launch(open, login));
        assert!(!is_login_launch(open, None));
        assert!(!is_login_launch(open, Some(u32::from_be_bytes(*b"svit"))));
        assert!(!is_login_launch(u32::from_be_bytes(*b"rapp"), login));
    }
}
