import { lineaVersion } from "@/lib/release";

export default function VersionApp() {
  return <p className="muted small version-app">{lineaVersion()}</p>;
}
