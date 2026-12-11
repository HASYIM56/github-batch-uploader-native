namespace Hasyim56.BatchUploader.Maui.Controls;

public partial class StatusBadgeView : ContentView
{
    public static readonly BindableProperty StatusTextProperty =
        BindableProperty.Create(nameof(StatusText), typeof(string), typeof(StatusBadgeView), "Ready");

    public static readonly BindableProperty BadgeColorProperty =
        BindableProperty.Create(nameof(BadgeColor), typeof(Color), typeof(StatusBadgeView), Color.FromArgb("#FFB000"));

    public StatusBadgeView()
    {
        InitializeComponent();
    }

    public string StatusText
    {
        get => (string)GetValue(StatusTextProperty);
        set => SetValue(StatusTextProperty, value);
    }

    public Color BadgeColor
    {
        get => (Color)GetValue(BadgeColorProperty);
        set => SetValue(BadgeColorProperty, value);
    }
}
