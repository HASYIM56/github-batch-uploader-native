namespace Hasyim56.BatchUploader.Maui.Behaviors;

public sealed class AccessibilityBehavior : Behavior<VisualElement>
{
    public static readonly BindableProperty HintTextProperty =
        BindableProperty.Create(nameof(HintText), typeof(string), typeof(AccessibilityBehavior), string.Empty);

    public string HintText
    {
        get => (string)GetValue(HintTextProperty);
        set => SetValue(HintTextProperty, value);
    }

    protected override void OnAttachedTo(VisualElement bindable)
    {
        base.OnAttachedTo(bindable);
        if (!string.IsNullOrWhiteSpace(HintText))
        {
            SemanticProperties.SetHint(bindable, HintText);
        }
    }
}
