using SignInResult = Microsoft.AspNetCore.Identity.SignInResult;
using System.Net;
using System.Security.Claims;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Restaurant.Modules.Foundation.Domain;
using Restaurant.Modules.Foundation.Identity;
using Restaurant.Modules.Foundation.Infrastructure;

namespace Restaurant.Api.Identity;

[Route("identity")]
[EnableRateLimiting("identity")]
[ResponseCache(NoStore = true)]
public sealed class IdentityController(
    UserManager<RestaurantUser> users,
    SignInManager<RestaurantUser> signIn,
    IdentityDbContext db,
    IAntiforgery antiforgery) : Controller
{
    private static readonly RestaurantUser UnknownUser = new();
    private static readonly PasswordHasher<RestaurantUser> DummyHasher = new();
    private static readonly string DummyPasswordHash = DummyHasher.HashPassword(UnknownUser, Guid.NewGuid().ToString());

    [HttpGet("sign-in")]
    public IActionResult SignInPage([FromQuery] string? returnUrl) =>
        IsIssuerReturn(returnUrl)
            ? Page("Sign in", "/identity/sign-in", returnUrl!, mfa: false)
            : BadRequest();

    [HttpPost("sign-in")]
    [ValidateAntiForgeryToken]
    [RequestFormLimits(ValueLengthLimit = 4096)]
    public async Task<IActionResult> SubmitPassword(
        [FromForm] string? email,
        [FromForm] string? password,
        [FromForm] string? returnUrl,
        CancellationToken cancellationToken)
    {
        if (!IsIssuerReturn(returnUrl))
        {
            return BadRequest();
        }

        var user = email is { Length: <= 256 } ? await users.FindByEmailAsync(email) : null;
        SignInResult result;
        if (user is not { IsActive: true } || password is not { Length: > 0 and <= 1024 } ||
            (await users.IsInRoleAsync(user, FoundationAccess.GlobalAdminRole) && !await users.GetTwoFactorEnabledAsync(user)))
        {
            DummyHasher.VerifyHashedPassword(UnknownUser, DummyPasswordHash, password ?? "");
            result = SignInResult.Failed;
        }
        else
        {
            result = await signIn.PasswordSignInAsync(user, password, isPersistent: false, lockoutOnFailure: true);
        }

        if (result.RequiresTwoFactor)
        {
            await RecordAsync(user?.Id, "password-accepted-mfa-required", cancellationToken);
            return RedirectToAction(nameof(MfaPage), new { returnUrl });
        }

        if (!result.Succeeded)
        {
            await RecordAsync(user?.Id, result.IsLockedOut ? "locked" : "password-denied", cancellationToken);
            return Page("Sign in", "/identity/sign-in", returnUrl!, mfa: false, failure: true);
        }

        return LocalRedirect(returnUrl!);
    }

    [HttpGet("mfa")]
    public async Task<IActionResult> MfaPage([FromQuery] string? returnUrl) =>
        IsIssuerReturn(returnUrl) && await signIn.GetTwoFactorAuthenticationUserAsync() is not null
            ? Page("Verify your sign-in", "/identity/mfa", returnUrl!, mfa: true)
            : BadRequest();

    [HttpPost("mfa")]
    [ValidateAntiForgeryToken]
    [RequestFormLimits(ValueLengthLimit = 4096)]
    public async Task<IActionResult> SubmitMfa(
        [FromForm] string? code,
        [FromForm] string? returnUrl,
        CancellationToken cancellationToken)
    {
        if (!IsIssuerReturn(returnUrl) ||
            await signIn.GetTwoFactorAuthenticationUserAsync() is not { IsActive: true } user)
        {
            return BadRequest();
        }

        var result = code is { Length: 6 } && code.All(char.IsAsciiDigit)
            ? await signIn.TwoFactorAuthenticatorSignInAsync(code, isPersistent: false, rememberClient: false)
            : SignInResult.Failed;
        if (!result.Succeeded)
        {
            await RecordAsync(user.Id, "mfa-denied", cancellationToken);
        }

        return result.Succeeded
            ? LocalRedirect(returnUrl!)
            : Page("Verify your sign-in", "/identity/mfa", returnUrl!, mfa: true, failure: true);
    }

    private bool IsIssuerReturn(string? url) =>
        url is { Length: <= 4096 } && Url.IsLocalUrl(url) &&
        url.StartsWith("/connect/authorize?", StringComparison.Ordinal);

    private async Task RecordAsync(Guid? userId, string outcome, CancellationToken cancellationToken)
    {
        db.LoginAudits.Add(new LoginAudit { UserId = userId, Outcome = outcome });
        await db.SaveChangesAsync(cancellationToken);
    }

    private ContentResult Page(string title, string action, string returnUrl, bool mfa, bool failure = false)
    {
        Response.Headers.ContentSecurityPolicy = "default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
        var antiforgeryTokens = antiforgery.GetAndStoreTokens(HttpContext);
        var fields = mfa
            ? """
                <p class="muted">Enter the six-digit code from your authenticator.</p>
                <p class="identity-field"><label for="code">Authenticator code</label>
                <input id="code" name="code" inputmode="numeric" autocomplete="one-time-code"
                       pattern="[0-9]{6}" maxlength="6" required></p>
              """
            : """
                <p class="identity-field"><label for="email">Email address</label>
                <input id="email" name="email" type="email" autocomplete="username" maxlength="256" required></p>
                <p class="identity-field"><label for="password">Password</label>
                <input id="password" name="password" type="password" autocomplete="current-password" maxlength="1024" required></p>
              """;
        var error = failure ? "<p class=\"notice error\" role=\"alert\">We could not verify your sign-in. Check your details and try again.</p>" : "";
        return Content($$"""
            <!doctype html>
            <html lang="en">
            <head>
              <meta charset="utf-8">
              <meta name="viewport" content="width=device-width, initial-scale=1">
              <title>{{title}} | Restaurant</title>
              <link rel="stylesheet" href="/identity-assets/foundation.css">
            </head>
            <body class="identity-page">
            <main class="identity-card" aria-labelledby="identity-title">
              <p class="eyebrow">Restaurant</p>
              <h1 id="identity-title">{{title}}</h1>
              {{error}}
              <form class="identity-form" action="{{action}}" method="post">
                <input type="hidden" name="{{WebUtility.HtmlEncode(antiforgeryTokens.FormFieldName)}}" value="{{WebUtility.HtmlEncode(antiforgeryTokens.RequestToken)}}">
                <input type="hidden" name="returnUrl" value="{{WebUtility.HtmlEncode(returnUrl)}}">
                {{fields}}
                <button type="submit">Continue</button>
              </form>
            </main>
            </body>
            </html>
            """, "text/html; charset=utf-8");
    }
}
