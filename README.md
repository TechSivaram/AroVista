# AroVista — SMART on FHIR application

React + Vite + TypeScript SMART App Launch 2.2 standalone authorization client for AroConnex FHIR R4.

## Included

- SMART discovery from `{VITE_FHIR_BASE_URL}/.well-known/smart-configuration`
- Standalone authorization-code flow using PKCE S256
- Standalone patient search using SMART `user/Patient.rs` permission
- Searchable patient list with FHIR Bundle pagination
- Selected Patient resource read and demographics view
- EHR-initiated launch remains separate and uses the EHR-provided `launch` handle and patient context
- Resource scopes for Patient, Observation and DiagnosticReport reads/searches
- OAuth callback state validation and token exchange
- Access token kept in `sessionStorage` for the current browser tab session
- FHIR connectivity check against `{VITE_FHIR_BASE_URL}/metadata`

## Prerequisites

- Node.js 20.19+ or 22.12+
- npm
- AroConnex running at `http://localhost:5197`
- TSCloak authorization server running at `http://localhost:3000`

## Setup

```bash
npm install
copy .env.example .env
npm run typecheck
npm run build
npm run dev
```

Open `http://localhost:5173`.

## Configuration

```env
VITE_SMART_CLIENT_ID=98f133892de4dea926d0be34bd0716d498a582b8e88aff04
VITE_SMART_REDIRECT_URI=http://localhost:5173/smart/callback
VITE_FHIR_BASE_URL=http://localhost:5197
```

No client secret belongs in this browser application. Register this as a public OAuth client with the exact redirect URI above and authorization-code + PKCE S256 enabled. The token endpoint must allow public-client token requests (no client secret) and browser CORS from `http://localhost:5173`.

## Standalone authorization request

The app reads the authorization and token endpoint URLs from AroConnex SMART discovery. It requests:

`scope=user/Patient.rs`

`aud` is the configured FHIR base URL. The authorization request uses `response_type=code`, `state`, `code_challenge`, and `code_challenge_method=S256`. It does not send an EHR `launch` parameter because this is standalone launch. The user/Patient scope authorizes AroVista to search and read Patient resources on behalf of the authenticated user; the app then displays the authorized patient list and reads the selected `Patient/{id}` resource. This is an app-side patient picker, not an authorization-server patient-context picker.

The callback verifies `state`, sends the authorization code and original PKCE verifier to the discovered token endpoint, and stores the returned token response in `sessionStorage`. The callback routes to the patient list for standalone launch. If an EHR launch returned a patient context, it routes directly to that Patient resource.

## Required server behavior

- SMART discovery returns valid absolute `authorization_endpoint` and `token_endpoint` URLs and advertises `S256`.
- TSCloak has the client registered as a public client with the exact redirect URI, authorization-code grant and PKCE S256.
- The token endpoint accepts public-client requests without a client secret.
- AroConnex discovery, TSCloak token endpoint and FHIR API CORS policies allow the app origin `http://localhost:5173`.
- AroConnex validates the issued bearer token and enforces `user/Patient.rs` for standalone Patient search/read and `patient/*.rs` for the EHR patient-context flow.
- TSCloak must grant the requested `user/Patient.rs` scope to this public client and ensure the authenticated user is restricted to the Patient resources they are permitted to access.

## Validation

```bash
npm run typecheck
npm run build
```

### EHR launch OIDC scope note

The EHR-initiated authorization request includes `openid` alongside `launch` and FHIR resource scopes. This is required when the authorization request uses the OIDC `claims` parameter.


## EHR launch troubleshooting

For an EHR launch, `launch` is an opaque launch handle issued by the EHR; it is not inherently a FHIR Patient ID. AroVista sends that handle unchanged to the authorization endpoint and expects the token response to include the SMART `patient` context claim. The app must not infer patient context from the launch handle.

Each new launch now clears any prior access token, launch context, and locally selected patient before starting authorization. If the token response omits `patient`, the EHR launch remains without patient context and AroConnex/TSCloak must be configured to resolve the supplied launch handle to the selected patient.
