using System.Text;
using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui.Services;

public sealed class MauiPlatformUtilityService : IPlatformUtilityService
{
    public async Task<bool> CopyToClipboardAsync(string text)
    {
        try
        {
            await Clipboard.Default.SetTextAsync(text).ConfigureAwait(true);
            return true;
        }
        catch
        {
            return false;
        }
    }

    public async Task OpenExternalUrlAsync(string url)
    {
        if (Uri.TryCreate(url, UriKind.Absolute, out var uri))
        {
            await Launcher.Default.OpenAsync(uri).ConfigureAwait(true);
        }
    }

    public async Task<(bool Saved, string? Path)> ExportLogFileAsync(string filename, string content)
    {
        try
        {
            var exportDir = Path.Combine(FileSystem.AppDataDirectory, "exported_logs");
            Directory.CreateDirectory(exportDir);
            var target = Path.Combine(exportDir, Path.GetFileName(filename));
            await File.WriteAllTextAsync(target, content, Encoding.UTF8).ConfigureAwait(true);
            return (true, target);
        }
        catch
        {
            return (false, null);
        }
    }

    public Task<BatterySnapshot> GetBatterySnapshotAsync()
    {
        try
        {
            var rawCharge = Battery.Default.ChargeLevel;
            var state = Battery.Default.State;
            var charging = state is BatteryState.Charging or BatteryState.Full or BatteryState.Unknown;
            var level = rawCharge < 0 || double.IsNaN(rawCharge)
                ? 100
                : Math.Clamp((int)Math.Round(rawCharge * 100), 1, 100);
            return Task.FromResult(new BatterySnapshot(level, charging));
        }
        catch
        {
            return Task.FromResult(new BatterySnapshot(100, true));
        }
    }

    public Task<NetworkSnapshot> GetNetworkSnapshotAsync()
    {
        try
        {
            var access = Connectivity.Current.NetworkAccess;
            var profiles = Connectivity.Current.ConnectionProfiles;
            var connected = access is NetworkAccess.Internet or NetworkAccess.ConstrainedInternet or NetworkAccess.Unknown;
            var connType = !connected
                ? "none"
                : profiles.Contains(ConnectionProfile.WiFi) || profiles.Contains(ConnectionProfile.Ethernet)
                    ? "wifi"
                    : "cellular";
            return Task.FromResult(new NetworkSnapshot(connected, connType));
        }
        catch
        {
            return Task.FromResult(new NetworkSnapshot(true, "wifi"));
        }
    }

    public async Task<(string? TextContent, string? ImageFilePath, bool TooLarge, bool IsBinary)> ReadFilePreviewAsync(
        string localPath,
        string mimeType,
        int maxBytes = 256 * 1024)
    {
        if (string.IsNullOrWhiteSpace(localPath) || !File.Exists(localPath))
        {
            return ("File lokal tidak tersedia di cache.", null, false, false);
        }

        var info = new FileInfo(localPath);
        var isImg = mimeType.StartsWith("image/", StringComparison.OrdinalIgnoreCase) ||
                    ExplorerSyntaxAndMarkdownHelper.IsImageFile(localPath);

        if (isImg)
        {
            return (null, localPath, info.Length > 10 * 1024 * 1024, false);
        }

        if (info.Length > maxBytes)
        {
            return (null, null, true, false);
        }

        var bytes = await File.ReadAllBytesAsync(localPath).ConfigureAwait(true);
        var zeroCount = bytes.Take(1024).Count(b => b == 0);
        if (zeroCount > 4)
        {
            return (null, null, false, true);
        }

        return (Encoding.UTF8.GetString(bytes), null, false, false);
    }
}
