import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Consultorio odontológico",
    short_name: "Consultorio",
    start_url: "/",
    display: "standalone",
    background_color: "#f2f6fb",
    theme_color: "#f2f6fb",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
