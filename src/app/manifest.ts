import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Consultorio odontológico",
    short_name: "Consultorio",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f7f7",
    theme_color: "#0f766e",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
