import { origin, resource, json } from "./oauth-http";
import { SCOPES } from "./data-schema";

export function authorizationMetadata() {
  const base = origin();
  return json({
    issuer: base,
    authorization_endpoint: base + "/oauth/authorize",
    token_endpoint: base + "/oauth/token",
    registration_endpoint: base + "/oauth/register",
    revocation_endpoint: base + "/oauth/revoke",
    scopes_supported: SCOPES,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: [
      "none",
      "client_secret_basic",
      "client_secret_post",
    ],
    revocation_endpoint_auth_methods_supported: [
      "none",
      "client_secret_basic",
      "client_secret_post",
    ],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  });
}

export function resourceMetadata() {
  return json({
    resource: resource(),
    authorization_servers: [origin()],
    scopes_supported: SCOPES,
    bearer_methods_supported: ["header"],
  });
}
