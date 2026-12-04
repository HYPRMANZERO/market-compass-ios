#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
fn main() {
    // Local bundled frontend only. No native command handlers, shell,
    // filesystem plugins, remote pages or privilege escalation.
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("Compass Desktop failed to start");
}
