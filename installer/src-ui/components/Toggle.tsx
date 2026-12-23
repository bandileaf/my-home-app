interface Props {
  on: boolean
  label: string
  onChange: (next: boolean) => void
}

export default function Toggle({ on, label, onChange }: Props) {
  return (
    <button
      type="button"
      className={`toggle${on ? ' on' : ''}`}
      aria-pressed={on}
      aria-label={label}
      onClick={() => onChange(!on)}
    >
      <span />
    </button>
  )
}
