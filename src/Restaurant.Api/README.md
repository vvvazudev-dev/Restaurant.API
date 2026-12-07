# Foundation API

Foundation uses ASP.NET Core 10, OpenIddict, ASP.NET Core Identity and PostgreSQL. The Angular applications call the same-origin versioned contract. The Development host can serve the three built applications from a single HTTPS origin for local integration.

## Development and verification

Use the SDK pinned in `global.json`. Build and test from the API repository root.

```sh
dotnet build Restaurant.slnx
dotnet test Restaurant.slnx
```

On a disposable PostgreSQL 17 database, apply `database/bootstrap-roles.sql` as the cluster administrator and provision a database owner for migrations. Create a separate non-superuser, NOBYPASSRLS runtime login that inherits `restaurant_runtime`. The runtime login needs database CONNECT and must have no CREATE rights in the application database or schemas. See [database setup](../../database/README.md).

Supply credentials through the environment or an approved secret provider. Set `ASPNETCORE_ENVIRONMENT=Development`, `ConnectionStrings__FoundationMigration`, and `Foundation__BffSecret` (a random secret of at least 32 characters). The Development issuer defaults to `https://localhost:7044/`. Set `Foundation__Issuer` to the same absolute HTTPS origin as the browser and server backchannel when using another hostname or port.

```sh
dotnet run --project src/Restaurant.Api -- --migrate
```

The migration creates the Identity, audit and tenant schemas and registers the confidential PKCE client. It is safe to rerun with the same configuration. Use the same BFF secret at runtime. A change to the secret must be coordinated with migration/client registration.

For synthetic sign-in fixtures, set `Foundation__Provision__Email`, `Foundation__Provision__DisplayName`, and `Foundation__Provision__Password` in the migration environment. Use an independent, synthetic password that passes the Identity policy. For a Global Admin fixture set `Foundation__Provision__GlobalAdmin=true` and supply an authenticator key via `Foundation__Provision__AuthenticatorKey` (32 uppercase base32 characters). Other fixtures can opt into MFA by supplying the key without the Global Admin flag.

```sh
dotnet run --project src/Restaurant.Api -- --provision-user
```

Provisioning prints the user UUID. Add a tenant, branch, and `portal.access` branch grant for the portal user using the disposable database administrator. The portal eligibility check resolves the user from the authenticated server session and checks their live branch grants. Global Admin eligibility requires an active admin role and verified TOTP.

Start the HTTPS host with `ConnectionStrings__Foundation` pointing to the separate restricted runtime login. Remove the migration connection from the serving process environment. The API checks the role and database isolation safeguards before handling identity and session-cookie requests.

```sh
dotnet run --project src/Restaurant.Api --urls https://localhost:7044
```

Trust the development HTTPS certificate in both the browser and the server's trust store. For an isolated local CA, supply `Foundation__BackchannelCaPath` in Development and configure Kestrel with a certificate issued by that CA and valid for the configured issuer hostname. The development CA chain must support online revocation. For disposable fixtures, put a loopback CRL distribution URL in the leaf certificate and serve the signed CA CRL there. The backchannel verifies certificate identity, trust, and revocation. Set `Foundation__UiRoot` in Development to an absolute directory containing `customer/index.html`, `portal/index.html`, and `global-admin/index.html` alongside their build assets. The applications are served at `/`, `/portal/` and `/global-admin/`.

The public readiness endpoint is `/api/v1/foundation/status`. It reports 503 when the database is missing, unmigrated, or the runtime isolation check fails. The [Foundation OpenAPI contract](../../contracts/foundation-v1.openapi.json) is served at `/openapi/v1.json` in Development.

## Authentication defaults

Identity and session endpoints require HTTPS. Identity accepts verified-email accounts and applies five-attempt lockout. Secure HttpOnly cookies reference encrypted PostgreSQL tickets for both the identity provider and the browser backend sessions. OIDC tokens stay in the browser backend's server-side ticket. The antiforgery token comes from `GET /api/v1/session/csrf`. Logout validates `X-CSRF-TOKEN`, revokes both server-side session tickets, and clears both cookies. An administrator's role removal, disabling MFA, an account lockout or disablement, and a changed Identity security stamp invalidate the applicable active session.

Development OpenIddict signing keys are ephemeral. Outside Development, configuration requires an explicit HTTPS issuer, separate OpenIddict signing and encryption certificates, and a persistent Data Protection key directory protected by a certificate. Certificate settings are `Foundation__SigningCertificatePath`, `Foundation__EncryptionCertificatePath`, and `Foundation__DataProtectionCertificatePath` with corresponding `CertificatePassword` values, plus `Foundation__DataProtectionPath`. Set `AllowedHosts` to the expected application hosts. Session lifetime, deployment topology, identity onboarding and operator credential lifecycle remain subject to the approved architecture's later modules and production design.

## SaaS Management

The same `--migrate` command applies the SaaS migration after Foundation on both empty databases and existing Foundation databases. Run it with the migration login before serving SaaS routes. In Development, the [SaaS OpenAPI contract](../../contracts/saas-v1.openapi.json) is served at `/openapi/saas-v1.json`.

Configure `Saas__Smtp__Host` and `Saas__Smtp__From` for owner verification and invitation delivery. The default port is 587 and can be set with `Saas__Smtp__Port`. The relay must support STARTTLS. Supply `Saas__Smtp__Username` and `Saas__Smtp__Password` together when the relay requires authentication. Codes expire after 30 minutes. The Portal verification form also accepts invitation codes for owners who need to create an account. Existing owners sign in to accept an invitation.

For disposable browser test fixtures in Development, `Foundation__SaasVerificationDirectory` can point to a private directory created by the fixture. The host then writes verification messages into that directory for the test to read.

Bootstrap permission administration with the database administrator by granting `saas.admin_permissions.manage` in `saas.admin_permissions` to a verified Global Admin account. Sign in with MFA and use the permissions endpoint to grant the specific capabilities operators require. The CI browser fixture seeds only its tested capabilities.

## Menu offers and public browsing

Run `--migrate` to apply the offer extension to an existing menu database. Items and branch overrides accept an optional `offer` with `kind` (`fixed` INR or `percentage`), positive `value`, and ordered UTC `startsAt`/`endsAt` timestamps. Send `null` to clear it. Active branch offers take precedence; inactive branch offers fall back to the master offer. Intervals include the start and exclude the end; prices round to two decimals and stop at zero.

`GET /api/v1/menu/tenants/{tenantId}/branches/{branchId}/public-catalog` requires no sign-in or dining session. It returns visible branch items with original and discounted prices and the active offer. Archived categories/items and scheduled unavailable items are omitted. The authenticated catalog retains its preview option. The contract is available at `/openapi/menu-v1.json` in Development.

### Shared identity styles at build time

API builds require the coordinated `Restaurant.UI` source checkout because sign-in and MFA reuse its single shared design-system source. Place it beside `Restaurant.API`, use `Restaurant.API/paired-ui` (preferred automatically when present), or pass `-p:RestaurantUiRoot=/absolute/path/to/Restaurant.UI` to build/test/publish. The build validates the required foundation, token and component styles and copies them into output/publish `identity-assets`; runtime deployments need only the published API artifacts.

The Foundation workflow always checks out the UI sources. Known developer feature pushes retain paired feature validation; UI-STD-001 pushes and PRs from the fixed developer API fork use the fixed developer UI feature branch. Other contexts, including upstream main and unrelated PR forks, use upstream UI main. UI-STD-001 therefore requires coordinated UI asset landing before API main builds. No PR-provided repository or arbitrary branch is used for the paired UI checkout.
