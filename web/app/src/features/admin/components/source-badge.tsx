import { Badge } from "@/components/ui/badge";

export type ConfigSource = "ENV" | "TOML" | "DB" | "DEFAULT";

const SOURCE_VARIANTS: Record<ConfigSource, "info" | "warn" | "good" | "secondary"> = {
  ENV: "warn",
  TOML: "info",
  DB: "good",
  DEFAULT: "secondary",
};

export function SourceBadge({ source }: { source: ConfigSource }) {
  return <Badge variant={SOURCE_VARIANTS[source]}>{source}</Badge>;
}
