import { useEnvironment } from "~/api/environment";
import { Badge } from "~/shared/ui/badge";
import { cn } from "~/shared/utils";
import { badgeFor } from "./environment-badge";

/** Says that this is not production. The CSK apps share its look; the names are not translated. */
export function EnvironmentBadge() {
  const badge = badgeFor(useEnvironment(), import.meta.env.DEV);
  if (!badge) return null;
  return (
    <Badge
      role="img"
      aria-label={badge.name}
      title={badge.name}
      className={cn("font-semibold", badge.className)}
    >
      {badge.text}
    </Badge>
  );
}
