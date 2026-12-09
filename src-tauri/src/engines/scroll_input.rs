//! The scroll step for scrolling capture: turns the mouse wheel down over the captured area.
//! Windows: SendInput. Linux X11: xdotool. Linux Wayland: the system's remote-desktop portal
//! (the system asks once per capture; the pointer must stay over the page, as Wayland apps may
//! not move it).

#[cfg_attr(windows, allow(unused_imports))] // AppError: Linux/macOS branches only
use crate::error::{AppError, AppResult};

pub enum Scroller {
    #[cfg(windows)]
    SendInput,
    #[cfg(not(windows))]
    Xdotool,
    #[cfg(target_os = "linux")]
    Portal(portal::PortalScroll),
}

impl Scroller {
    /// Whatever works on this system, or why nothing does.
    pub fn open() -> AppResult<Self> {
        #[cfg(windows)]
        return Ok(Self::SendInput);
        #[cfg(not(windows))]
        {
            #[cfg(target_os = "linux")]
            if is_wayland() {
                return portal::PortalScroll::open().map(Self::Portal);
            }
            let ok = std::process::Command::new("xdotool").arg("version").output().is_ok_and(|o| o.status.success());
            if ok {
                Ok(Self::Xdotool)
            } else {
                Err(AppError::Unsupported("scrolling capture needs the \"xdotool\" program (install it from your system's software store)".into()))
            }
        }
    }

    /// Three wheel notches down at (x, y) on the desktop (Wayland: wherever the pointer is).
    pub fn down(&self, x: i32, y: i32) {
        match self {
            #[cfg(windows)]
            Self::SendInput => send_input_wheel(x, y),
            #[cfg(not(windows))]
            Self::Xdotool => {
                let _ = std::process::Command::new("xdotool").args(xdotool_args(x, y)).status();
            }
            #[cfg(target_os = "linux")]
            Self::Portal(p) => {
                let _ = (x, y);
                p.down();
            }
        }
    }
}

#[cfg(target_os = "linux")]
fn is_wayland() -> bool {
    std::env::var("XDG_SESSION_TYPE").is_ok_and(|t| t.eq_ignore_ascii_case("wayland")) || std::env::var_os("WAYLAND_DISPLAY").is_some()
}

#[cfg(windows)]
fn send_input_wheel(x: i32, y: i32) {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_WHEEL, MOUSEINPUT};
    use windows_sys::Win32::UI::WindowsAndMessaging::SetCursorPos;
    // SAFETY: plain input calls with a fully initialised INPUT.
    unsafe {
        SetCursorPos(x, y);
        let input = INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 { mi: MOUSEINPUT { dx: 0, dy: 0, mouseData: (-360i32) as u32, dwFlags: MOUSEEVENTF_WHEEL, time: 0, dwExtraInfo: 0 } },
        };
        SendInput(1, &input, std::mem::size_of::<INPUT>() as i32);
    }
}

/// Arguments for one scroll step with xdotool: point, then wheel button 5 three times. Pure.
#[cfg_attr(windows, allow(dead_code))]
pub fn xdotool_args(x: i32, y: i32) -> Vec<String> {
    ["mousemove", &x.to_string(), &y.to_string(), "click", "--repeat", "3", "5"].map(String::from).to_vec()
}

#[cfg(target_os = "linux")]
mod portal {
    use crate::error::{AppError, AppResult};
    use ashpd::desktop::remote_desktop::{Axis, DeviceType, NotifyPointerAxisDiscreteOptions, RemoteDesktop, SelectDevicesOptions, StartOptions};
    use ashpd::desktop::{CreateSessionOptions, Session};

    /// A remote-desktop session allowed to send pointer events.
    pub struct PortalScroll {
        proxy: RemoteDesktop,
        session: Session<RemoteDesktop>,
    }

    fn err(e: ashpd::Error) -> AppError {
        AppError::Unsupported(format!("scrolling capture needs permission to control the pointer ({e})"))
    }

    impl PortalScroll {
        /// Asks the system for pointer control (it shows its own dialog). Blocking.
        pub fn open() -> AppResult<Self> {
            tauri::async_runtime::block_on(async {
                let proxy = RemoteDesktop::new().await.map_err(err)?;
                let session = proxy.create_session(CreateSessionOptions::default()).await.map_err(err)?;
                proxy.select_devices(&session, SelectDevicesOptions::default().set_devices(DeviceType::POINTER)).await.map_err(err)?;
                proxy.start(&session, None, StartOptions::default()).await.map_err(err)?.response().map_err(err)?;
                Ok(Self { proxy, session })
            })
        }

        pub fn down(&self) {
            let _ = tauri::async_runtime::block_on(self.proxy.notify_pointer_axis_discrete(&self.session, Axis::Vertical, 3, NotifyPointerAxisDiscreteOptions::default()));
        }
    }

    impl Drop for PortalScroll {
        fn drop(&mut self) {
            let _ = tauri::async_runtime::block_on(self.session.close());
        }
    }
}
