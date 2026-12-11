using Hasyim56.BatchUploader.Maui.Core.Models;
using Hasyim56.BatchUploader.Maui.Views;

namespace Hasyim56.BatchUploader.Maui;

public partial class AppShell : Shell
{
    public AppShell()
    {
        InitializeComponent();
        Routing.RegisterRoute(NavigationRoutes.WorkflowDetail, typeof(WorkflowDetailPage));
    }
}
