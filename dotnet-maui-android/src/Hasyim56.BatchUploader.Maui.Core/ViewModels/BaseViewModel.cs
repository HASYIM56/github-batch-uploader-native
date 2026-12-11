using Hasyim56.BatchUploader.Maui.Core.Mvvm;
using Hasyim56.BatchUploader.Maui.Core.Services;

namespace Hasyim56.BatchUploader.Maui.Core.ViewModels;

public abstract class BaseViewModel : ObservableObject
{
    private string _title = string.Empty;
    private bool _isBusy;
    private bool _isLoading;
    private bool _isEmpty;
    private bool _hasError;
    private string _errorMessage = string.Empty;
    private string _emptyMessage = "Belum ada data untuk ditampilkan.";

    public string Title
    {
        get => _title;
        protected set => SetProperty(ref _title, value);
    }

    public bool IsBusy
    {
        get => _isBusy;
        protected set => SetProperty(ref _isBusy, value, onChanged: () => OnPropertyChanged(nameof(IsNotBusy)));
    }

    public bool IsNotBusy => !IsBusy;

    public bool IsLoading
    {
        get => _isLoading;
        protected set => SetProperty(ref _isLoading, value);
    }

    public bool IsEmpty
    {
        get => _isEmpty;
        protected set => SetProperty(ref _isEmpty, value);
    }

    public bool HasError
    {
        get => _hasError;
        protected set => SetProperty(ref _hasError, value);
    }

    public string ErrorMessage
    {
        get => _errorMessage;
        protected set => SetProperty(ref _errorMessage, value);
    }

    public string EmptyMessage
    {
        get => _emptyMessage;
        protected set => SetProperty(ref _emptyMessage, value);
    }

    protected void ClearError()
    {
        HasError = false;
        ErrorMessage = string.Empty;
    }

    protected void SetError(Exception ex)
    {
        HasError = true;
        ErrorMessage = SecretRedactor.Redact(ex.Message);
    }

    protected void SetErrorMessage(string message)
    {
        HasError = true;
        ErrorMessage = SecretRedactor.Redact(message);
    }
}
