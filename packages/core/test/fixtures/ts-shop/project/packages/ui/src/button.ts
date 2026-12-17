/** Props of a button. */
export type ButtonProps = { label: string; onClick?: () => void };

/** Renders a button as text. */
export function Button(props: ButtonProps): string {
  return props.onClick ? `[${props.label}]` : props.label;
}
