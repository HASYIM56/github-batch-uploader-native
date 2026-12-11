using Hasyim56.BatchUploader.Maui.Core.ViewModels;

namespace Hasyim56.BatchUploader.Maui.Views;

public partial class WorkflowBuilderPage : ContentPage
{
    private readonly WorkflowBuilderViewModel _viewModel;

    public WorkflowBuilderPage(WorkflowBuilderViewModel viewModel)
    {
        InitializeComponent();
        BindingContext = _viewModel = viewModel;
    }

    protected override async void OnAppearing()
    {
        base.OnAppearing();
        await _viewModel.LoadAsync();
    }
}
