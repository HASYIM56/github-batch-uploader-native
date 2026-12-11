using Hasyim56.BatchUploader.Maui.Core.ViewModels;

namespace Hasyim56.BatchUploader.Maui.Views;

[QueryProperty(nameof(WorkflowId), "workflowId")]
public partial class WorkflowDetailPage : ContentPage
{
    private readonly WorkflowDetailViewModel _viewModel;
    private string _workflowId = string.Empty;

    public WorkflowDetailPage(WorkflowDetailViewModel viewModel)
    {
        InitializeComponent();
        BindingContext = _viewModel = viewModel;
    }

    public string WorkflowId
    {
        get => _workflowId;
        set => _workflowId = value ?? string.Empty;
    }

    protected override async void OnAppearing()
    {
        base.OnAppearing();
        if (!string.IsNullOrWhiteSpace(_workflowId))
        {
            await _viewModel.LoadByIdAsync(_workflowId);
        }
    }
}
