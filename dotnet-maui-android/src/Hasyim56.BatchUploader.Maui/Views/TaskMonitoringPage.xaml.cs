using Hasyim56.BatchUploader.Maui.Core.ViewModels;

namespace Hasyim56.BatchUploader.Maui.Views;

public partial class TaskMonitoringPage : ContentPage
{
    private readonly TaskMonitoringViewModel _viewModel;

    public TaskMonitoringPage(TaskMonitoringViewModel viewModel)
    {
        InitializeComponent();
        BindingContext = _viewModel = viewModel;
    }

    protected override void OnAppearing()
    {
        base.OnAppearing();
        _viewModel.Refresh();
    }
}
