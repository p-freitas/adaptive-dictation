import React from "react";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?:
    | "primary"
    | "primary-soft"
    | "secondary"
    | "outline"
    | "warning"
    | "danger"
    | "danger-ghost"
    | "ghost";
  size?: "sm" | "md" | "lg";
}

export const Button: React.FC<ButtonProps> = ({
  children,
  className = "",
  variant = "primary",
  size = "md",
  ...props
}) => {
  const baseClasses =
    "font-medium rounded-[9px] border transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer";

  const variantClasses = {
    primary:
      "text-on-primary bg-background-ui border-background-ui hover:bg-background-ui/85 hover:border-background-ui/85",
    "primary-soft":
      "text-text-strong bg-logo-primary/15 border-transparent hover:bg-logo-primary/25",
    secondary:
      "text-text-strong bg-surface-raised border-line hover:bg-line hover:border-line-strong",
    // For screens where secondary's grey fill reads as disabled (onboarding)
    outline:
      "text-text-strong bg-transparent border-line-strong hover:border-plum",
    // Secondary's neutral resting look, but hover/focus use the semantic
    // --color-warning token (theme.css) instead of the pink accent — for
    // buttons sitting on warning surfaces like SecureInputWarning
    warning:
      "text-text-strong bg-wash border-line hover:bg-warning-wash hover:border-warning",
    danger:
      "text-on-primary bg-error border-error hover:bg-error/85 hover:border-error/85",
    "danger-ghost":
      "text-error border-transparent hover:bg-error-wash focus:bg-error-wash",
    ghost: "text-current border-transparent hover:bg-line",
  };

  const sizeClasses = {
    sm: "px-2 py-1 text-xs",
    md: "px-3.5 py-[6px] text-sm",
    lg: "px-4 py-2 text-base",
  };

  return (
    <button
      className={`${baseClasses} ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
};
