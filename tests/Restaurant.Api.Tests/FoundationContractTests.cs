using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Restaurant.Api.Identity;
using Restaurant.Modules.Foundation.Identity;

namespace Restaurant.Api.Tests;

public sealed class FoundationContractTests(WebApplicationFactory<Program> factory)
    : IClassFixture<WebApplicationFactory<Program>>
{
    [Fact]
    public async Task Missing_database_reports_unavailable_with_matching_correlation()
    {
        using var client = CreateClient();
        using var response = await client.GetAsync("/api/v1/foundation/status");
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(503, body.GetProperty("status").GetInt32());
        Assert.Equal(response.Headers.GetValues("X-Correlation-ID").Single(),
            body.GetProperty("correlationId").GetString());
    }

    [Fact]
    public async Task Anonymous_session_contains_no_identity_or_tokens_and_is_not_cacheable()
    {
        using var client = CreateClient();
        using var response = await client.GetAsync("/api/v1/session");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(body.GetProperty("authenticated").GetBoolean());
        Assert.Equal(JsonValueKind.Null, body.GetProperty("displayName").ValueKind);
        Assert.Equal(2, body.EnumerateObject().Count());
    }

    [Theory]
    [InlineData("portal")]
    [InlineData("globalAdmin")]
    public async Task Anonymous_app_access_is_denied(string app)
    {
        using var client = CreateClient();
        using var response = await client.GetAsync("/api/v1/session/access?app=" + app);
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Null(response.Headers.Location);
    }

    [Theory]
    [InlineData("/api/v1/session/login?app=https://untrusted.example")]
    [InlineData("/api/v1/session/access?app=unknown")]
    [InlineData("/identity/sign-in?returnUrl=https://untrusted.example")]
    public async Task Invalid_app_or_return_url_is_rejected_without_redirect(string route)
    {
        using var client = CreateClient();
        using var response = await client.GetAsync(route);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Null(response.Headers.Location);
    }

    [Theory]
    [InlineData("/api/v1/session/login?app=portal")]
    [InlineData("/identity/sign-in?returnUrl=%2Fconnect%2Fauthorize%3Ftest%3D1")]
    [InlineData("/api/v1/session/csrf")]
    public async Task Sensitive_routes_reject_http(string route)
    {
        using var client = CreateClient("http");
        using var response = await client.GetAsync(route);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Null(response.Headers.Location);
        Assert.False(response.Headers.Contains("Set-Cookie"));
    }

    [Fact]
    public async Task Logout_requires_valid_antiforgery_header_and_cookie()
    {
        using var client = CreateClient();
        using var invalid = await client.PostAsync("/api/v1/session/logout", null);
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);

        using var tokenResponse = await client.GetAsync("/api/v1/session/csrf");
        Assert.Equal(HttpStatusCode.OK, tokenResponse.StatusCode);
        var cookie = tokenResponse.Headers.GetValues("Set-Cookie").Single();
        Assert.StartsWith("__Host-restaurant-csrf=", cookie);
        Assert.Contains("; secure", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("; httponly", cookie, StringComparison.OrdinalIgnoreCase);
        var token = (await tokenResponse.Content.ReadFromJsonAsync<JsonElement>())
            .GetProperty("requestToken").GetString();
        Assert.False(string.IsNullOrEmpty(token));

        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/session/logout");
        request.Headers.Add("X-CSRF-TOKEN", token);
        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
    }

    [Theory]
    [InlineData("sign-in")]
    [InlineData("mfa")]
    public async Task Credential_forms_reject_posts_without_antiforgery(string form)
    {
        using var client = CreateClient();
        using var body = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["returnUrl"] = "/connect/authorize?client_id=test"
        });
        using var response = await client.PostAsync("/identity/" + form, body);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Sign_in_uses_shared_styles_without_weakening_page_security()
    {
        using var client = CreateClient();
        using var response = await client.GetAsync(
            "/identity/sign-in?returnUrl=%2Fconnect%2Fauthorize%3Fclient_id%3Dtest%26x%3D%22%3C");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        Assert.Equal("default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
            response.Headers.GetValues("Content-Security-Policy").Single());
        var html = await response.Content.ReadAsStringAsync();
        Assert.Contains("href=\"/identity-assets/foundation.css\"", html);
        Assert.Contains("aria-labelledby=\"identity-title\"", html);
        Assert.Contains("name=\"__RequestVerificationToken\"", html);
        Assert.Contains("&amp;x=&quot;&lt;", html);
        Assert.DoesNotContain("<style", html);
        Assert.DoesNotContain("<script", html);
        Assert.Contains("autocomplete=\"current-password\"", html);

        using var css = await client.GetAsync("/identity-assets/foundation.css");
        Assert.Equal(HttpStatusCode.OK, css.StatusCode);
        Assert.Equal("text/css", css.Content.Headers.ContentType?.MediaType);
        foreach (var asset in new[] { "tokens.css", "components.css" })
        {
            using var shared = await client.GetAsync("/identity-assets/design-system/" + asset);
            Assert.Equal(HttpStatusCode.OK, shared.StatusCode);
            Assert.Equal("text/css", shared.Content.Headers.ContentType?.MediaType);
        }
        using var privateFile = await client.GetAsync("/identity-assets/AGENTS.md");
        Assert.Equal(HttpStatusCode.NotFound, privateFile.StatusCode);
    }

    [Fact]
    public void Issuer_and_bff_cookies_use_revocable_server_side_tickets()
    {
        var options = factory.Services.GetRequiredService<IOptionsMonitor<CookieAuthenticationOptions>>();
        Assert.IsType<DatabaseTicketStore>(options.Get(IdentityConstants.ApplicationScheme).SessionStore);
        Assert.IsType<DatabaseTicketStore>(options.Get(FoundationIdentitySettings.BrowserScheme).SessionStore);
        Assert.Null(options.Get(IdentityConstants.TwoFactorUserIdScheme).SessionStore);
    }

    private HttpClient CreateClient(string scheme = "https") => factory.CreateClient(
        new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri(scheme + "://localhost"),
            AllowAutoRedirect = false
        });
}
