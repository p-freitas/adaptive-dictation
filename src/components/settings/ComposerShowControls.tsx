import React from "react";
import { useTranslation } from "react-i18next";
import { ToggleSwitch } from "../ui/ToggleSwitch";
import { useSettings } from "../../hooks/useSettings";

interface ComposerShowControlsProps {
  descriptionMode?: "inline" | "tooltip";
  grouped?: boolean;
}

export const ComposerShowControls: React.FC<ComposerShowControlsProps> =
  React.memo(({ descriptionMode = "tooltip", grouped = false }) => {
    const { t } = useTranslation();
    const { getSetting, updateSetting, isUpdating } = useSettings();

    return (
      <ToggleSwitch
        checked={getSetting("composer_show_controls") ?? false}
        onChange={(enabled) => updateSetting("composer_show_controls", enabled)}
        isUpdating={isUpdating("composer_show_controls")}
        label={t("settings.general.composerShowControls.label")}
        description={t("settings.general.composerShowControls.description")}
        descriptionMode={descriptionMode}
        grouped={grouped}
      />
    );
  });
