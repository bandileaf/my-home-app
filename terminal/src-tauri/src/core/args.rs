//! 실행 인수 읽기. "--이름 값" 꼴과 "--pos x,y", "--detached" 를 한 곳에서 해석한다.

// "--이름 값" 꼴의 실행 인수에서 값을 읽는다
pub fn read_arg_value(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

// "--pos x,y": 탭을 끌어다 놓은 화면 위치(실제 픽셀)
pub fn read_start_position(args: &[String]) -> Option<(i32, i32)> {
    let text = read_arg_value(args, "--pos")?;
    let (x, y) = text.split_once(',')?;
    Some((x.trim().parse().ok()?, y.trim().parse().ok()?))
}
