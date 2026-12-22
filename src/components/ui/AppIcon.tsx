import icon from "../../assets/app-icon.svg";

/** Icon of the app. Decorative: its name is always written nearby. */
export function AppIcon({ className }: { className?: string }) {
  return <img src={icon} alt="" draggable={false} className={className} />;
}
