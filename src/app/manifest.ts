import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Backplane",
    short_name: "Backplane",
    description: "Your private agent feed.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#101412",
    theme_color: "#101412",
    icons: [
      { src: "/icons/app-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/app-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
