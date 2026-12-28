/**
 * SocialAuthButton
 * A single social provider authentication button.
 *
 * TODO: Wire up real OAuth during the backend/auth integration phase.
 * Until then, clicking logs a console note and does nothing.
 */

"use client";

import { cn } from "@/lib/utils";
import GoogleIcon from "@/components/icons/GoogleIcon";
import GitHubIcon from "@/components/icons/GitHubIcon";
import FacebookIcon from "@/components/icons/FacebookIcon";

export type SocialProvider = "google" | "github" | "facebook";

interface SocialProviderConfig {
  label: string;
  icon: React.ReactNode;
}

const PROVIDER_CONFIG: Record<SocialProvider, SocialProviderConfig> = {
  google: {
    label: "Continue with Google",
    icon: <GoogleIcon />,
  },
  github: {
    label: "Continue with GitHub",
    icon: <GitHubIcon />,
  },
  facebook: {
    label: "Continue with Facebook",
    icon: <FacebookIcon />,
  },
};

// Placeholder — replace with real OAuth call during backend integration.

interface SocialAuthButtonProps {
  provider: SocialProvider;
  onClick?: (provider: SocialProvider) => void;
}

export default function SocialAuthButton({ provider, onClick }: SocialAuthButtonProps) {
  const { label, icon } = PROVIDER_CONFIG[provider];

  const handleClick = () => {
    if (onClick) {
      onClick(provider);
    } else {
      console.info(
        `[DBIT Incubation Centre] Social auth for "${provider}" is not yet configured. ` +
          `This will be connected during the OAuth/backend integration phase.`
      );
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label={label}
      data-provider={provider}
      className={cn(
        "flex min-h-11 min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-1",
        "rounded-sm border border-slate-300 bg-white",
        "px-1.5 py-2 text-sm font-medium text-slate-700 sm:px-3",
        "transition-colors duration-150",
        "hover:bg-slate-50 hover:border-slate-300",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/40",
        "disabled:pointer-events-none disabled:opacity-50"
      )}
    >
      {icon}
      <span className="text-xs sm:text-sm">
        {label.replace("Continue with ", "")}
      </span>
    </button>
  );
}
