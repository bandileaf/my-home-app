
use crate::core::args::read_start_position;
use crate::core::system;
use tauri::State;

#[derive(Default)]
pub struct MoveTrace {
    pub events: std::sync::atomic::AtomicU64,
    pub app_move_at: std::sync::atomic::AtomicU64,
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub fn describe_window(window: &tauri::WebviewWindow) -> String {
    let pos = window.outer_position().map(|p| format!("{},{}", p.x, p.y)).unwrap_or_else(|_| "?".into());
    let outer = window.outer_size().map(|s| format!("{}x{}", s.width, s.height)).unwrap_or_else(|_| "?".into());
    let inner = window.inner_size().map(|s| format!("{}x{}", s.width, s.height)).unwrap_or_else(|_| "?".into());
    let monitor = window.current_monitor().ok().flatten().map(|m| {
        let w = m.work_area();
        format!("모니터 위치 {},{} 배율 {} 작업영역 {},{} {}x{}", m.position().x, m.position().y, m.scale_factor(), w.position.x, w.position.y, w.size.width, w.size.height)
    }).unwrap_or_else(|| "모니터 ?".into());
    let maximized = window.is_maximized().unwrap_or(false);
    format!("위치 {} 바깥 {} 안쪽 {} 최대화 {} | {}", pos, outer, inner, maximized, monitor)
}

#[tauri::command]
pub fn count_monitors(window: tauri::WebviewWindow) -> Result<usize, String> {
    Ok(window.available_monitors().map_err(|e| e.to_string())?.len())
}

pub fn clamp_into_area(window: &tauri::WebviewWindow, area: tauri::PhysicalRect<i32, u32>) -> Result<(), String> {
    let text = |e: tauri::Error| e.to_string();
    let outer = window.outer_size().map_err(text)?;
    let over_w = outer.width.saturating_sub(area.size.width);
    let over_h = outer.height.saturating_sub(area.size.height);
    if over_w > 0 || over_h > 0 {
        let inner = window.inner_size().map_err(text)?;
        window.set_size(tauri::PhysicalSize::new(inner.width.saturating_sub(over_w), inner.height.saturating_sub(over_h))).map_err(text)?;
    }
    let size = window.outer_size().map_err(text)?;
    let pos = window.outer_position().map_err(text)?;
    let max_x = area.position.x + area.size.width.saturating_sub(size.width) as i32;
    let max_y = area.position.y + area.size.height.saturating_sub(size.height) as i32;
    let x = pos.x.clamp(area.position.x, max_x.max(area.position.x));
    let y = pos.y.clamp(area.position.y, max_y.max(area.position.y));
    if x != pos.x || y != pos.y {
        window.set_position(tauri::PhysicalPosition::new(x, y)).map_err(text)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn move_to_monitor(window: tauri::WebviewWindow, step: i32, log: State<'_, system::LogPath>, trace: State<'_, MoveTrace>) -> Result<(), String> {
    let text = |e: tauri::Error| e.to_string();
    trace.app_move_at.store(now_ms(), std::sync::atomic::Ordering::Relaxed);
    let mut monitors = window.available_monitors().map_err(text)?;
    if monitors.len() < 2 {
        return Ok(());
    }
    monitors.sort_by_key(|m| (m.position().x, m.position().y));
    let current = window.current_monitor().map_err(text)?.ok_or("no monitor")?;
    let index = monitors.iter().position(|m| m.position() == current.position()).unwrap_or(0);
    let from = *monitors[index].work_area();
    let to_monitor = &monitors[(index as i32 + step).rem_euclid(monitors.len() as i32) as usize];
    let to = *to_monitor.work_area();
    let maximized = window.is_maximized().map_err(text)?;
    system::write_log(&log.0, &format!("[앱 이동] 시작({}): {}", if step >= 0 { "다음" } else { "이전" }, describe_window(&window)));
    if maximized {
        window.unmaximize().map_err(text)?;
    }
    let from_scale = monitors[index].scale_factor();
    let ratio = to_monitor.scale_factor() / from_scale;
    let inner = window.inner_size().map_err(text)?;
    let position = window.outer_position().map_err(text)?;
    let old_size = window.outer_size().map_err(text)?;
    let frame_w = (old_size.width.saturating_sub(inner.width) as f64 * ratio).round() as u32;
    let frame_h = (old_size.height.saturating_sub(inner.height) as f64 * ratio).round() as u32;
    let mut inner_w = (inner.width as f64 * ratio).round() as u32;
    let mut inner_h = (inner.height as f64 * ratio).round() as u32;
    inner_w = inner_w.min(to.size.width.saturating_sub(frame_w));
    inner_h = inner_h.min(to.size.height.saturating_sub(frame_h));
    let (outer_w, outer_h) = (inner_w + frame_w, inner_h + frame_h);
    let scale_x = to.size.width as f64 / from.size.width.max(1) as f64;
    let scale_y = to.size.height as f64 / from.size.height.max(1) as f64;
    let x = to.position.x + ((position.x - from.position.x) as f64 * scale_x).round() as i32;
    let y = to.position.y + ((position.y - from.position.y) as f64 * scale_y).round() as i32;
    system::write_log(&log.0, &format!("[앱 이동] 계산 목표: 위치 {},{} 바깥 {}x{} 안쪽 {}x{} (배율 비 {:.3}, 틀 {}x{})", x, y, outer_w, outer_h, inner_w, inner_h, ratio, frame_w, frame_h));
    window.set_position(tauri::PhysicalPosition::new(x, y)).map_err(text)?;
    window.set_size(tauri::PhysicalSize::new(inner_w, inner_h)).map_err(text)?;
    std::thread::sleep(std::time::Duration::from_millis(80));
    clamp_into_area(&window, to)?;
    system::write_log(&log.0, &format!("[앱 이동] 끝: {}", describe_window(&window)));
    if maximized {
        window.maximize().map_err(text)?;
    }
    trace.app_move_at.store(now_ms(), std::sync::atomic::Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub fn show_main_window(window: tauri::WebviewWindow) -> Result<(), String> {
    let text = |e: tauri::Error| e.to_string();
    let cursor = window.cursor_position().ok();
    let monitors = window.available_monitors().map_err(text)?;
    let under_cursor = cursor.and_then(|c| {
        monitors.iter().find(|m| {
            let (p, s) = (m.position(), m.size());
            c.x >= p.x as f64 && c.x < (p.x + s.width as i32) as f64 && c.y >= p.y as f64 && c.y < (p.y + s.height as i32) as f64
        }).cloned()
    });
    let args: Vec<String> = std::env::args().collect();
    if let Some((px, py)) = read_start_position(&args) {
        let at = monitors.iter().find(|m| {
            let (p, s) = (m.position(), m.size());
            px >= p.x && px < p.x + s.width as i32 && py >= p.y && py < p.y + s.height as i32
        });
        if let Some(monitor) = at {
            window.set_position(tauri::PhysicalPosition::new(px - 80, py - 16)).map_err(text)?;
            clamp_into_area(&window, *monitor.work_area())?;
            window.show().map_err(text)?;
            return window.set_focus().map_err(text);
        }
    }
    let target = under_cursor.or(window.primary_monitor().map_err(text)?).or_else(|| monitors.first().cloned());
    if let Some(monitor) = target {
        let area = *monitor.work_area();
        window.set_position(tauri::PhysicalPosition::new(area.position.x + 20, area.position.y + 20)).map_err(text)?;
        clamp_into_area(&window, area)?;
        let size = window.outer_size().map_err(text)?;
        let x = area.position.x + (area.size.width.saturating_sub(size.width) / 2) as i32;
        let y = area.position.y + (area.size.height.saturating_sub(size.height) / 2) as i32;
        window.set_position(tauri::PhysicalPosition::new(x, y)).map_err(text)?;
    }
    window.show().map_err(text)?;
    window.set_focus().map_err(text)
}

