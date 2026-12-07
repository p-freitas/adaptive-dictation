import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { SegmentedControl } from "../ui/SegmentedControl";
import { GeneralSettings } from "./general/GeneralSettings";
import { AdvancedSettings } from "./advanced/AdvancedSettings";
import { AboutSettings } from "./about/AboutSettings";

type Part = "general" | "advanced" | "about";

const PARTS: Record<Part, React.FC> = {
  general: GeneralSettings,
  advanced: AdvancedSettings,
  about: AboutSettings,
};

/** All settings, in three parts picked at the top. */
export const SettingsPage: React.FC = () => {
  const { t } = useTranslation();
  const [part, setPart] = useState<Part>("general");
  const Part = PARTS[part];

  return (
    <div className="max-w-3xl w-full mx-auto flex flex-col gap-8">
      <SegmentedControl<Part>
        label={t("nav.settings")}
        value={part}
        onChange={setPart}
        options={(["general", "advanced", "about"] as const).map((p) => ({
          value: p,
          label: t(`sidebar.${p}`),
        }))}
      />
      <Part />
    </div>
  );
};
