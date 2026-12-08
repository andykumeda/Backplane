// Adding a platform here also adds its card and identity option.
export const platforms = [
  { id: "nod", name: "Nod" },
  { id: "dot", name: "Dot", oauthOnly: true },
  { id: "duet", name: "Duet" },
  { id: "openbot", name: "OpenBot" },
  { id: "hermes", name: "Hermes" },
] as const;
