using Hasyim56.BatchUploader.Maui.Core.ViewModels;

namespace Hasyim56.BatchUploader.Maui.Views;

public partial class RepositoryManagementPage : ContentPage
{
    private readonly RepositoryManagementViewModel _viewModel;

    public RepositoryManagementPage(RepositoryManagementViewModel viewModel)
    {
        InitializeComponent();
        BindingContext = _viewModel = viewModel;
    }

    protected override async void OnAppearing()
    {
        base.OnAppearing();
        await _viewModel.InitializeAsync();
    }
}
