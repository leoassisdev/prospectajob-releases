use serde_json::{json, Value};
use tauri::Emitter;
use tauri_plugin_shell::process::CommandEvent;
use tauri_plugin_shell::ShellExt;

const API_BASE: &str = "https://prospectajob-api-sp.fly.dev";

// Login: retorna o token JWT.
#[tauri::command]
async fn login(email: String, password: String) -> Result<Value, String> {
    let client = reqwest::Client::new();
    let res = client
        .post(format!("{API_BASE}/api/auth/login"))
        .json(&json!({ "email": email, "password": password }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = res.status();
    let body: Value = res.json().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(body["error"].as_str().unwrap_or("Falha no login").to_string());
    }
    Ok(body)
}

// Extrai leads: roda o sidecar (Chrome do usuario), envia os leads pro backend.
#[tauri::command]
async fn run_scrape(
    app: tauri::AppHandle,
    niche: String,
    location: String,
    token: String,
) -> Result<Value, String> {
    let input = json!({ "niche": niche, "location": location }).to_string();
    let sidecar = app.shell().sidecar("scraper").map_err(|e| e.to_string())?;
    let (mut rx, _child) = sidecar.args([input]).spawn().map_err(|e| e.to_string())?;

    let mut stdout = String::new();
    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(line) => stdout.push_str(&String::from_utf8_lossy(&line)),
            CommandEvent::Stderr(line) => {
                let s = String::from_utf8_lossy(&line);
                for l in s.lines() {
                    if let Ok(v) = serde_json::from_str::<Value>(l) {
                        if v.get("progress").is_some() {
                            let _ = app.emit("scrape-progress", v["progress"].clone());
                        }
                    }
                }
            }
            CommandEvent::Terminated(_) => break,
            _ => {}
        }
    }

    let parsed: Value = serde_json::from_str(stdout.trim())
        .map_err(|_| "Não consegui ler o resultado do extrator".to_string())?;
    if parsed.get("error").and_then(|e| e.as_str()) == Some("CHROME_NAO_ENCONTRADO") {
        return Err("Google Chrome não encontrado. Instale o Chrome para usar o extrator.".into());
    }
    let results = parsed["results"].clone();
    let count = results.as_array().map(|a| a.len()).unwrap_or(0);

    // Cria a campanha (sem scrape no servidor) e envia os leads
    let client = reqwest::Client::new();
    let camp_name = format!("{niche} — {location}");
    let camp: Value = client
        .post(format!("{API_BASE}/api/campaigns"))
        .bearer_auth(&token)
        .json(&json!({ "name": camp_name, "niche": niche, "location": location, "source": "desktop" }))
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    let campaign_id = camp["id"].as_str().ok_or("Falha ao criar campanha")?.to_string();

    let _ = app.emit("scrape-progress", json!({ "cur": count, "total": count, "msg": "Salvando na sua conta…" }));
    client
        .post(format!("{API_BASE}/api/campaigns/{campaign_id}/leads"))
        .bearer_auth(&token)
        .json(&json!({ "results": results }))
        .send()
        .await
        .map_err(|e| e.to_string())?;

    Ok(json!({ "ok": true, "total": count, "campaignId": campaign_id }))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![login, run_scrape])
        .run(tauri::generate_context!())
        .expect("erro ao rodar o ProspectaJob Desktop");
}
