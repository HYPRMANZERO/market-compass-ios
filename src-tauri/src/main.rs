#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{io::{Read, Write}, path::PathBuf, process::{Command,Stdio}, thread, time::{Duration,Instant}};
const MAX_IMAGE:usize=2*1024*1024;
const MAX_OUTPUT:u64=256*1024;
fn run_ocr(encoded:String)->Result<String,String>{
    if encoded.len()>MAX_IMAGE*4/3+8{return Err("OCR image exceeds safety budget.".into());}
    let bytes=STANDARD.decode(encoded).map_err(|_|"Invalid OCR image.")?;
    if bytes.len()<24||bytes.len()>MAX_IMAGE||&bytes[..8]!=b"\x89PNG\r\n\x1a\n"||&bytes[12..16]!=b"IHDR"{return Err("Invalid or oversized PNG.".into());}
    let w=u32::from_be_bytes(bytes[16..20].try_into().map_err(|_|"Invalid PNG.")?);
    let h=u32::from_be_bytes(bytes[20..24].try_into().map_err(|_|"Invalid PNG.")?);
    if w==0||h==0||w>4096||h>4096||u64::from(w)*u64::from(h)>3_200_000{return Err("OCR page exceeds pixel safety budget.".into());}
    // Only an owner-configured local binary; never accept a path or command
    // from the webview. No temporary PDF, password, cloud or raw-image log.
    let executable=PathBuf::from(std::env::var_os("MC_TESSERACT_EXE").ok_or("Local OCR engine is not configured.")?);
    if !executable.is_absolute()||!executable.is_file(){return Err("Local OCR engine is not configured.".into());}
    let mut child=Command::new(executable).args(["stdin","stdout","-l","eng","--psm","6"])
      .env("OMP_THREAD_LIMIT","1").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
      .spawn().map_err(|_|"Local OCR engine unavailable.")?;
    let mut stdin=child.stdin.take().ok_or("OCR input unavailable.")?;
    let stdout=child.stdout.take().ok_or("OCR output unavailable.")?;
    let input=thread::spawn(move||stdin.write_all(&bytes));
    let output=thread::spawn(move||{let mut result=Vec::new();stdout.take(MAX_OUTPUT+1).read_to_end(&mut result).map(|_|result)});
    let start=Instant::now();
    let status=loop{
        match child.try_wait(){
            Ok(Some(status))=>break Some(status),
            Ok(None) if start.elapsed()<Duration::from_secs(45)=>thread::sleep(Duration::from_millis(50)),
            _=>{let _=child.kill();let _=child.wait();break None;}
        }
    };
    let written=input.join().ok().and_then(Result::ok).is_some();
    let result=output.join().ok().and_then(Result::ok).ok_or("OCR output unavailable.")?;
    if !written||!status.map(|s|s.success()).unwrap_or(false)||result.len() as u64>MAX_OUTPUT{return Err("OCR failed or exceeded its time/output budget.".into());}
    let text=String::from_utf8(result).map_err(|_|"Invalid OCR text.")?;
    if text.trim().is_empty(){return Err("OCR produced no readable text.".into());}
    Ok(text)
}
#[tauri::command]
async fn recognize_pdf_page(image_base64:String)->Result<String,String>{
    use std::sync::atomic::{AtomicBool,Ordering};
    static RUNNING:AtomicBool=AtomicBool::new(false);
    if RUNNING.swap(true,Ordering::AcqRel){return Err("Another local OCR page is processing.".into());}
    struct Guard;
    impl Drop for Guard{fn drop(&mut self){RUNNING.store(false,Ordering::Release);}}
    let guard=Guard;
    tauri::async_runtime::spawn_blocking(move||{let _guard=guard;run_ocr(image_base64)}).await.map_err(|_|"Local OCR task failed.".to_string())?
}
fn main(){
    tauri::Builder::default().invoke_handler(tauri::generate_handler![recognize_pdf_page])
      .run(tauri::generate_context!()).expect("Compass desktop runtime failed");
}
