
pub fn read_arg_value(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

pub fn read_start_position(args: &[String]) -> Option<(i32, i32)> {
    let text = read_arg_value(args, "--pos")?;
    let (x, y) = text.split_once(',')?;
    Some((x.trim().parse().ok()?, y.trim().parse().ok()?))
}
