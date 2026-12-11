using Hasyim56.BatchUploader.Maui.Core.ViewModels;

namespace Hasyim56.BatchUploader.Maui.Views;

[QueryProperty(nameof(WorkflowId), "workflowId")]
public partial class BatchUploadManagerPage : ContentPage
{
    private readonly BatchUploadManagerViewModel _viewModel;
    private string? _workflowId;

    public BatchUploadManagerPage(BatchUploadManagerViewModel viewModel)
    {
        InitializeComponent();
        BindingContext = _viewModel = viewModel;
    }

    public string? WorkflowId
    {
        get => _workflowId;
        set => _workflowId = value;
    }

    protected override async void OnAppearing()
    {
        base.OnAppearing();
        await _viewModel.ApplyWorkflowPresetAsync(_workflowId);
    }
}
