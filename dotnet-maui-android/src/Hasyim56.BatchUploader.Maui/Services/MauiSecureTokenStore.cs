using Hasyim56.BatchUploader.OctokitProvider;

namespace Hasyim56.BatchUploader.Maui.Services;

/// <summary>
/// Implements OctokitProvider's existing ISecureTokenStore contract using official .NET MAUI SecureStorage
/// backed by Android Keystore / EncryptedSharedPreferences.
/// </summary>
public sealed class MauiSecureTokenStore : ISecureTokenStore
{
    private const string PatStorageKey = "hasyim56_github_pat_secure_v1";
    private string? _cachedToken;

    public async Task SaveTokenAsync(string token, CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        var cleaned = GitHubCommitService.SanitizeToken(token);
        if (string.IsNullOrWhiteSpace(cleaned))
        {
            throw new ArgumentException("Personal Access Token tidak boleh kosong.", nameof(token));
        }

        _cachedToken = cleaned;
        try
        {
            await SecureStorage.Default.SetAsync(PatStorageKey, cleaned).ConfigureAwait(false);
        }
        catch
        {
            try
            {
                SecureStorage.Default.Remove(PatStorageKey);
                await SecureStorage.Default.SetAsync(PatStorageKey, cleaned).ConfigureAwait(false);
            }
            catch (Exception retryEx)
            {
                System.Diagnostics.Debug.WriteLine($"SecureStorage write fallback (kept in session cache): {retryEx.Message}");
            }
        }
    }

    public async Task<string?> GetTokenAsync(CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        if (!string.IsNullOrWhiteSpace(_cachedToken))
        {
            return _cachedToken;
        }

        try
        {
            var stored = await SecureStorage.Default.GetAsync(PatStorageKey).ConfigureAwait(false);
            var cleaned = GitHubCommitService.SanitizeToken(stored);
            _cachedToken = string.IsNullOrWhiteSpace(cleaned) ? null : cleaned;
            return _cachedToken;
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"SecureStorage read error: {ex.Message}");
            return null;
        }
    }

    public Task ClearTokenAsync(CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        _cachedToken = null;
        try
        {
            SecureStorage.Default.Remove(PatStorageKey);
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"SecureStorage clear error: {ex.Message}");
        }
        return Task.CompletedTask;
    }
}
