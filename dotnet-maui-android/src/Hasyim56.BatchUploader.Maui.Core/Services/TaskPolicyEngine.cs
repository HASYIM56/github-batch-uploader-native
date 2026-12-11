using Hasyim56.BatchUploader.Maui.Core.Models;

namespace Hasyim56.BatchUploader.Maui.Core.Services;

public static class TaskPolicyEngine
{
    public static readonly BackgroundSyncPolicy DefaultPolicy = new();

    private static readonly Dictionary<TaskLifecycleStatus, TaskLifecycleAction[]> ValidTransitions = new()
    {
        [TaskLifecycleStatus.Pending] = [TaskLifecycleAction.Start, TaskLifecycleAction.Pause, TaskLifecycleAction.Cancel, TaskLifecycleAction.Fail],
        [TaskLifecycleStatus.Running] = [TaskLifecycleAction.Pause, TaskLifecycleAction.Complete, TaskLifecycleAction.Fail, TaskLifecycleAction.Cancel],
        [TaskLifecycleStatus.Paused] = [TaskLifecycleAction.Resume, TaskLifecycleAction.Start, TaskLifecycleAction.Cancel, TaskLifecycleAction.Fail],
        [TaskLifecycleStatus.Failed] = [TaskLifecycleAction.Retry, TaskLifecycleAction.Cancel],
        [TaskLifecycleStatus.Cancelled] = [TaskLifecycleAction.Retry],
        [TaskLifecycleStatus.Completed] = []
    };

    public static int GetEffectiveConcurrency(int requestedConcurrency, BackgroundSyncPolicy policy, BatterySnapshot battery)
    {
        var clamped = Math.Clamp(requestedConcurrency, 1, 8);
        if (!policy.BatterySaver) return clamped;
        if (!battery.IsCharging && battery.LevelPercent <= 20) return 1;
        if (!battery.IsCharging && battery.LevelPercent <= 35) return Math.Min(clamped, 2);
        return clamped;
    }

    public static (bool Allowed, string? Reason) CanScheduleWithConstraints(
        BackgroundSyncPolicy policy,
        NetworkSnapshot network,
        BatterySnapshot battery)
    {
        if (!network.Connected || string.Equals(network.ConnectionType, "none", StringComparison.OrdinalIgnoreCase))
        {
            return (false, "Tidak ada koneksi internet. Menunggu jaringan kembali terhubung.");
        }

        if (policy.WifiOnly && !string.Equals(network.ConnectionType, "wifi", StringComparison.OrdinalIgnoreCase))
        {
            return (false, "Mode Wi-Fi Only aktif. Menunggu koneksi Wi-Fi untuk hemat kuota.");
        }

        if (policy.BatterySaver && !battery.IsCharging && battery.LevelPercent < 10)
        {
            return (false, "Baterai di bawah 10% (Battery Saver aktif). Hubungkan charger atau lanjutkan manual.");
        }

        return (true, null);
    }

    public static int ComputeRetryDelayMs(
        int retryCount,
        int baseDelayMs = 1500,
        int maxDelayMs = 30000,
        double jitterRatio = 0.0,
        double? randomUnit = null)
    {
        var safeCount = Math.Max(0, retryCount);
        var capped = (int)Math.Min(maxDelayMs, baseDelayMs * Math.Pow(2, safeCount));
        if (jitterRatio <= 0) return capped;

        var safeJitter = Math.Clamp(jitterRatio, 0.0, 0.5);
        var unit = Math.Clamp(randomUnit ?? Random.Shared.NextDouble(), 0.0, 1.0);
        var offset = (int)Math.Round((unit * 2 - 1) * capped * safeJitter);
        return Math.Clamp(capped + offset, 500, maxDelayMs);
    }

    public static TrackedBackgroundTask TransitionStatus(
        TrackedBackgroundTask task,
        TaskLifecycleAction action,
        long? nowMs = null,
        string? phaseOverride = null,
        string? errorOverride = null)
    {
        if (!ValidTransitions.TryGetValue(task.Status, out var allowed) || !allowed.Contains(action))
        {
            return task;
        }

        var nextStatus = action switch
        {
            TaskLifecycleAction.Start or TaskLifecycleAction.Resume => TaskLifecycleStatus.Running,
            TaskLifecycleAction.Pause => TaskLifecycleStatus.Paused,
            TaskLifecycleAction.Complete => TaskLifecycleStatus.Completed,
            TaskLifecycleAction.Fail => TaskLifecycleStatus.Failed,
            TaskLifecycleAction.Cancel => TaskLifecycleStatus.Cancelled,
            TaskLifecycleAction.Retry => TaskLifecycleStatus.Pending,
            _ => task.Status
        };

        var nextRetry = action == TaskLifecycleAction.Retry ? task.RetryCount + 1 : task.RetryCount;

        return task with
        {
            Status = nextStatus,
            RetryCount = nextRetry,
            CurrentPhase = phaseOverride ?? task.CurrentPhase,
            ErrorMessage = errorOverride ?? task.ErrorMessage,
            UpdatedAtMs = nowMs ?? DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
        };
    }

    public static IReadOnlyList<TrackedBackgroundTask> RecoverInterruptedTasks(IEnumerable<TrackedBackgroundTask> tasks, long? nowMs = null)
    {
        var ts = nowMs ?? DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        return tasks.Select(t =>
            t.Status == TaskLifecycleStatus.Running
                ? t with
                {
                    Status = TaskLifecycleStatus.Paused,
                    WasRecoveredFromInterruption = true,
                    CurrentPhase = "Terhenti saat aplikasi ditutup/background — siap dilanjutkan",
                    UpdatedAtMs = ts
                }
                : t).ToList();
    }
}
