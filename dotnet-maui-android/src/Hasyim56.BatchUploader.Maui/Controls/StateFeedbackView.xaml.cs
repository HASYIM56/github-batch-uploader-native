namespace Hasyim56.BatchUploader.Maui.Controls;

public partial class StateFeedbackView : ContentView
{
    public static readonly BindableProperty IsLoadingProperty =
        BindableProperty.Create(nameof(IsLoading), typeof(bool), typeof(StateFeedbackView), false);

    public static readonly BindableProperty HasErrorProperty =
        BindableProperty.Create(nameof(HasError), typeof(bool), typeof(StateFeedbackView), false);

    public static readonly BindableProperty ErrorMessageProperty =
        BindableProperty.Create(nameof(ErrorMessage), typeof(string), typeof(StateFeedbackView), string.Empty);

    public static readonly BindableProperty IsEmptyProperty =
        BindableProperty.Create(nameof(IsEmpty), typeof(bool), typeof(StateFeedbackView), false);

    public static readonly BindableProperty EmptyMessageProperty =
        BindableProperty.Create(nameof(EmptyMessage), typeof(string), typeof(StateFeedbackView), "Belum ada data.");

    public static readonly BindableProperty EmptyIllustrationProperty =
        BindableProperty.Create(nameof(EmptyIllustration), typeof(string), typeof(StateFeedbackView), "empty_queue_illustration.png");

    public StateFeedbackView()
    {
        InitializeComponent();
    }

    public bool IsLoading { get => (bool)GetValue(IsLoadingProperty); set => SetValue(IsLoadingProperty, value); }
    public bool HasError { get => (bool)GetValue(HasErrorProperty); set => SetValue(HasErrorProperty, value); }
    public string ErrorMessage { get => (string)GetValue(ErrorMessageProperty); set => SetValue(ErrorMessageProperty, value); }
    public bool IsEmpty { get => (bool)GetValue(IsEmptyProperty); set => SetValue(IsEmptyProperty, value); }
    public string EmptyMessage { get => (string)GetValue(EmptyMessageProperty); set => SetValue(EmptyMessageProperty, value); }
    public string EmptyIllustration { get => (string)GetValue(EmptyIllustrationProperty); set => SetValue(EmptyIllustrationProperty, value); }
}
