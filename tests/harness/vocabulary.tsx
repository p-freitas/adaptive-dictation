// The Settings → Vocabulary list on its own, for tests/vocabulary.spec.ts.
import ReactDOM from "react-dom/client";
import "@/i18n";
import { LearnedVocabulary } from "@/components/settings/LearnedVocabulary";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <LearnedVocabulary descriptionMode="inline" />,
);
