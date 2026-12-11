using Hasyim56.BatchUploader.Maui.Core.ViewModels;

namespace Hasyim56.BatchUploader.Maui.Views;

public partial class UploadHistoryPage : ContentPage
{
    private readonly UploadHistoryViewModel _viewModel;

    public UploadHistoryPage(UploadHistoryViewModel viewModel)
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
