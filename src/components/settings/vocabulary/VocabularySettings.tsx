import React from "react";
import { SettingsGroup } from "../../ui/SettingsGroup";
import { LearnedVocabulary } from "../LearnedVocabulary";

/** The words recognition should get right: the user's own and the learned ones. */
export const VocabularySettings: React.FC = () => (
  <div className="max-w-3xl w-full mx-auto space-y-6">
    <SettingsGroup>
      <LearnedVocabulary descriptionMode="tooltip" grouped />
    </SettingsGroup>
  </div>
);
