import React from "react";
import { useTranslation } from "react-i18next";
import { SettingsGroup } from "../../ui/SettingsGroup";
import { CustomWords } from "../CustomWords";
import { LearnedVocabulary } from "../LearnedVocabulary";

/** The words recognition should get right: the user's own and the learned ones. */
export const VocabularySettings: React.FC = () => {
  const { t } = useTranslation();

  return (
    <div className="max-w-3xl w-full mx-auto space-y-6">
      <SettingsGroup title={t("settings.vocabulary.groups.custom")}>
        <CustomWords descriptionMode="tooltip" grouped />
      </SettingsGroup>
      <SettingsGroup title={t("settings.vocabulary.groups.learning")}>
        <LearnedVocabulary descriptionMode="tooltip" grouped />
      </SettingsGroup>
    </div>
  );
};
