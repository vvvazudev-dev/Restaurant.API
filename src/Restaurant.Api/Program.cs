using System.Threading.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Npgsql;
using Restaurant.Api.Saas;
using Restaurant.Api.Identity;
using Restaurant.Modules.Foundation.Application;
using Restaurant.Modules.Foundation.Infrastructure;
using Restaurant.Modules.Saas.Application;
using Restaurant.Modules.Saas.Infrastructure;
using Restaurant.Modules.Saas.RestaurantManagement;
using Restaurant.Modules.Saas.MenuManagement;

var initialization = args.FirstOrDefault() is "--migrate" or "--provision-user";
var builder = WebApplication.CreateBuilder(initialization ? [] : args);
builder.Services.AddFoundationIdentity(builder.Configuration, builder.Environment, initialization);
builder.Services.AddScoped<FoundationService>();
builder.Services.AddDbContext<SaasDbContext>((provider, options) =>
    options.UseNpgsql(provider.GetRequiredService<NpgsqlDataSource>(), postgres =>
        postgres.MigrationsHistoryTable("__saas_migrations_history", "public")));
builder.Services.TryAddSingleton(TimeProvider.System);
builder.Services.AddScoped<SaasStore>();
builder.Services.AddScoped<SaasRegistrationService>();
builder.Services.AddScoped<SaasTenantService>();
builder.Services.AddScoped<SaasCommercialService>();
builder.Services.AddScoped<SaasOperationsService>();
builder.Services.AddScoped<RestaurantProfileService>();
builder.Services.AddScoped<RestaurantStaffService>();
builder.Services.AddScoped<MenuService>();
if (builder.Environment.IsDevelopment() &&
    builder.Configuration["Foundation:SaasVerificationDirectory"] is { Length: > 0 } verificationDirectory)
{
    builder.Services.AddSingleton<ISaasVerificationDelivery>(
        new DevelopmentSaasVerificationDelivery(verificationDirectory));
}
else
{
    builder.Services.AddSingleton<ISaasVerificationDelivery, SmtpSaasVerificationDelivery>();
}
builder.Services.AddScoped<IFoundationRepository, FoundationRepository>();
builder.Services.AddSingleton<RuntimeDatabaseGuard>();
builder.Services.AddControllersWithViews();
builder.Services.AddProblemDetails(options =>
{
    options.CustomizeProblemDetails = context =>
        context.ProblemDetails.Extensions["correlationId"] = context.HttpContext.TraceIdentifier;
});
builder.Services.AddAntiforgery(options =>
{
    options.HeaderName = "X-CSRF-TOKEN";
    options.Cookie.Name = "__Host-restaurant-csrf";
    options.Cookie.SecurePolicy = CookieSecurePolicy.Always;
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Strict;
});
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.AddPolicy("identity", context => RateLimitPartition.GetFixedWindowLimiter(
        context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = 30,
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0
        }));
});

var app = builder.Build();
if (initialization)
{
    await FoundationSetup.RunAsync(app.Services, args[0], app.Lifetime.ApplicationStopping);
    return;
}

app.Use(async (context, next) =>
{
    context.TraceIdentifier = System.Diagnostics.Activity.Current?.TraceId.ToHexString()
        ?? Guid.NewGuid().ToString("N");
    context.Response.OnStarting(() =>
    {
        context.Response.Headers["X-Correlation-ID"] = context.TraceIdentifier;
        context.Response.Headers.XContentTypeOptions = "nosniff";
        context.Response.Headers["Referrer-Policy"] = "no-referrer";
        return Task.CompletedTask;
    });
    await next(context);
});
app.UseExceptionHandler();
app.UseStatusCodePages();
app.UseRouting();
app.UseRateLimiter();
app.Use(async (context, next) =>
{
    var settings = context.RequestServices.GetRequiredService<FoundationIdentitySettings>();
    var path = context.Request.Path;
    var authenticationRoute = path.StartsWithSegments("/connect") ||
        path.StartsWithSegments("/identity") || path == "/signin-oidc" ||
        path == "/api/v1/session/login";
    var saasRoute = path.StartsWithSegments("/api/v1/saas");
    var menuRoute = path.StartsWithSegments("/api/v1/menu");
    var restaurantRoute = path.StartsWithSegments("/api/v1/restaurant");
    var restaurantRegistration = path.StartsWithSegments("/api/v1/restaurant/invitations/register");
    var requiresHttps = authenticationRoute || saasRoute || restaurantRoute || menuRoute || path.StartsWithSegments("/api/v1/session");
    var hasSession = context.Request.Cookies.ContainsKey("__Host-restaurant-session");
    if (requiresHttps && !context.Request.IsHttps)
    {
        await Results.Problem(statusCode: StatusCodes.Status400BadRequest, title: "HTTPS is required")
            .ExecuteAsync(context);
        return;
    }

    if (settings.HasDatabase && (authenticationRoute || hasSession || restaurantRegistration) &&
        !await context.RequestServices.GetRequiredService<RuntimeDatabaseGuard>()
            .IsIsolatedAsync(context.RequestAborted))
    {
        await Results.Problem(statusCode: StatusCodes.Status503ServiceUnavailable,
                title: "Foundation unavailable")
            .ExecuteAsync(context);
        return;
    }

    if (saasRoute && (hasSession || path.StartsWithSegments("/api/v1/saas/signup")) &&
        (!settings.HasDatabase || !await context.RequestServices.GetRequiredService<RuntimeDatabaseGuard>()
            .IsSaasIsolatedAsync(context.RequestAborted)))
    {
        await Results.Problem(statusCode: StatusCodes.Status503ServiceUnavailable,
                title: "SaaS management unavailable")
            .ExecuteAsync(context);
        return;
    }

    if (restaurantRoute && (hasSession || restaurantRegistration) &&
        (!settings.HasDatabase || !await context.RequestServices.GetRequiredService<RuntimeDatabaseGuard>()
            .IsRestaurantIsolatedAsync(context.RequestAborted)))
    {
        await Results.Problem(statusCode: StatusCodes.Status503ServiceUnavailable,
                title: "Restaurant management unavailable")
            .ExecuteAsync(context);
        return;
    }

    if (menuRoute && hasSession &&
        (!settings.HasDatabase || !await context.RequestServices.GetRequiredService<RuntimeDatabaseGuard>()
            .IsMenuIsolatedAsync(context.RequestAborted)))
    {
        await Results.Problem(statusCode: StatusCodes.Status503ServiceUnavailable,
                title: "Menu management unavailable")
            .ExecuteAsync(context);
        return;
    }

    await next(context);
});
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();

var identityAssets = Path.Combine(AppContext.BaseDirectory, "identity-assets");
if (Directory.Exists(identityAssets))
{
    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = new PhysicalFileProvider(identityAssets),
        RequestPath = "/identity-assets"
    });
}

if (app.Environment.IsDevelopment())
{
    app.MapGet("/openapi/v1.json", () => Results.File(
        Path.Combine(AppContext.BaseDirectory, "contracts", "foundation-v1.openapi.json"),
        "application/json"));
    app.MapGet("/openapi/saas-v1.json", () => Results.File(
        Path.Combine(AppContext.BaseDirectory, "contracts", "saas-v1.openapi.json"),
        "application/json"));
    app.MapGet("/openapi/restaurant-v1.json", () => Results.File(
        Path.Combine(AppContext.BaseDirectory, "contracts", "restaurant-v1.openapi.json"),
        "application/json"));
    app.MapGet("/openapi/menu-v1.json", () => Results.File(
        Path.Combine(AppContext.BaseDirectory, "contracts", "menu-v1.openapi.json"),
        "application/json"));
    if (builder.Configuration["Foundation:UiRoot"] is { Length: > 0 } root)
    {
        var files = new PhysicalFileProvider(Path.GetFullPath(root));
        MapUi("customer", "");
        MapUi("portal", "/portal");
        MapUi("global-admin", "/global-admin");

        void MapUi(string folder, string prefix)
        {
            var path = Path.Combine(files.Root, folder);
            if (!Directory.Exists(path))
            {
                return;
            }

            var provider = new PhysicalFileProvider(path);
            app.UseStaticFiles(new StaticFileOptions { FileProvider = provider, RequestPath = prefix });
            app.MapGet(prefix + "/", () => Results.File(Path.Combine(path, "index.html"), "text/html"));
        }
    }
}

await app.RunAsync();

public partial class Program;
