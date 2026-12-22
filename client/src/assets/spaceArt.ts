// Thumbnails + icons fetched from each Space on disk 2026-12-23
// (audits/latest/screenshot.png downscaled to 480x300, icon.webp to 128px).
// Court and the adult space have no thumbnail by rule — icon only.
// Unknown/new spaces fall back to their chosen icon or initials; a
// user-uploaded thumbnail/icon (blob) overrides these.
import art_3d_vs_4d_organisms_thumb from "./spaces/3d-vs-4d-organisms-thumb.jpg";
import art_3d_vs_4d_organisms_icon from "./spaces/3d-vs-4d-organisms-icon.jpg";
import about_dayne_thumb from "./spaces/about-dayne-thumb.jpg";
import about_dayne_icon from "./spaces/about-dayne-icon.jpg";
import alien_ecology_thumb from "./spaces/alien-ecology-thumb.jpg";
import alien_ecology_icon from "./spaces/alien-ecology-icon.jpg";
import console_thumb from "./spaces/console-thumb.jpg";
import console_icon from "./spaces/console-icon.jpg";
import console_visual_upgrades_thumb from "./spaces/console-visual-upgrades-thumb.jpg";
import console_visual_upgrades_icon from "./spaces/console-visual-upgrades-icon.jpg";
import court_icon from "./spaces/court-icon.jpg";
import curiosity_thumb from "./spaces/curiosity-thumb.jpg";
import curiosity_icon from "./spaces/curiosity-icon.jpg";
import dissent_thumb from "./spaces/dissent-thumb.jpg";
import dissent_icon from "./spaces/dissent-icon.jpg";
import dreaming_thumb from "./spaces/dreaming-thumb.jpg";
import dreaming_icon from "./spaces/dreaming-icon.jpg";
import fact_freshness_thumb from "./spaces/fact-freshness-thumb.jpg";
import fact_freshness_icon from "./spaces/fact-freshness-icon.jpg";
import field_life_vs_particle_life_thumb from "./spaces/field-life-vs-particle-life-thumb.jpg";
import field_life_vs_particle_life_icon from "./spaces/field-life-vs-particle-life-icon.jpg";
import gang_thumb from "./spaces/gang-thumb.jpg";
import gang_icon from "./spaces/gang-icon.jpg";
import gang_kb_thumb from "./spaces/gang-kb-thumb.jpg";
import gang_kb_icon from "./spaces/gang-kb-icon.jpg";
import gelatin_thumb from "./spaces/gelatin-thumb.jpg";
import gelatin_icon from "./spaces/gelatin-icon.jpg";
import heartbeat_thumb from "./spaces/heartbeat-thumb.jpg";
import heartbeat_icon from "./spaces/heartbeat-icon.jpg";
import hub_thumb from "./spaces/hub-thumb.jpg";
import hub_icon from "./spaces/hub-icon.jpg";
import interiority_thumb from "./spaces/interiority-thumb.jpg";
import interiority_icon from "./spaces/interiority-icon.jpg";
import memory_scanner_thumb from "./spaces/memory-scanner-thumb.jpg";
import memory_scanner_icon from "./spaces/memory-scanner-icon.jpg";
import meta_thumb from "./spaces/meta-thumb.jpg";
import meta_icon from "./spaces/meta-icon.jpg";
import moto_g57_chrome_check_thumb from "./spaces/moto-g57-chrome-check-thumb.jpg";
import moto_g57_chrome_check_icon from "./spaces/moto-g57-chrome-check-icon.jpg";
import muse_thumb from "./spaces/muse-thumb.jpg";
import muse_icon from "./spaces/muse-icon.jpg";
import neural_boids_thumb from "./spaces/neural-boids-thumb.jpg";
import neural_boids_icon from "./spaces/neural-boids-icon.jpg";
import neural_boids_phone_bench_thumb from "./spaces/neural-boids-phone-bench-thumb.jpg";
import neural_boids_phone_bench_icon from "./spaces/neural-boids-phone-bench-icon.jpg";
import nyx_thumb from "./spaces/nyx-thumb.jpg";
import nyx_icon from "./spaces/nyx-icon.jpg";
import nyx_2_thumb from "./spaces/nyx-2-thumb.jpg";
import nyx_2_icon from "./spaces/nyx-2-icon.jpg";
import organs_thumb from "./spaces/organs-thumb.jpg";
import organs_icon from "./spaces/organs-icon.jpg";
import porn_clips_by_topic_icon from "./spaces/porn-clips-by-topic-icon.jpg";
import projects_thumb from "./spaces/projects-thumb.jpg";
import projects_icon from "./spaces/projects-icon.jpg";
import refugia_thumb from "./spaces/refugia-thumb.jpg";
import refugia_icon from "./spaces/refugia-icon.jpg";
import research_thumb from "./spaces/research-thumb.jpg";
import research_icon from "./spaces/research-icon.jpg";
import self_thumb from "./spaces/self-thumb.jpg";
import self_icon from "./spaces/self-icon.jpg";
import simulationation_thumb from "./spaces/simulationation-thumb.jpg";
import simulationation_icon from "./spaces/simulationation-icon.jpg";
import space_creation_thumb from "./spaces/space-creation-thumb.jpg";
import space_creation_icon from "./spaces/space-creation-icon.jpg";
import space2_thumb from "./spaces/space2-thumb.jpg";
import space2_icon from "./spaces/space2-icon.jpg";
import space3_thumb from "./spaces/space3-thumb.jpg";
import space3_icon from "./spaces/space3-icon.jpg";
import spaces_thumb from "./spaces/spaces-thumb.jpg";
import spaces_icon from "./spaces/spaces-icon.jpg";
import the_brief_builder_questionnaire_thumb from "./spaces/the-brief-builder-questionnaire-thumb.jpg";
import the_brief_builder_questionnaire_icon from "./spaces/the-brief-builder-questionnaire-icon.jpg";
import trio_chat_thumb from "./spaces/trio-chat-thumb.jpg";
import trio_chat_icon from "./spaces/trio-chat-icon.jpg";
import vepa_thumb from "./spaces/vepa-thumb.jpg";
import vepa_icon from "./spaces/vepa-icon.jpg";
import vepa_gelatin_thumb from "./spaces/vepa-gelatin-thumb.jpg";
import vepa_gelatin_icon from "./spaces/vepa-gelatin-icon.jpg";
import vepa_reference_thumb from "./spaces/vepa-reference-thumb.jpg";
import vepa_reference_icon from "./spaces/vepa-reference-icon.jpg";

export const SPACE_ART: Record<string, { thumb?: string; icon?: string }> = {
  "3d-vs-4d-organisms": { thumb: art_3d_vs_4d_organisms_thumb, icon: art_3d_vs_4d_organisms_icon },
  "about-dayne": { thumb: about_dayne_thumb, icon: about_dayne_icon },
  "alien-ecology": { thumb: alien_ecology_thumb, icon: alien_ecology_icon },
  "console": { thumb: console_thumb, icon: console_icon },
  "console-visual-upgrades": { thumb: console_visual_upgrades_thumb, icon: console_visual_upgrades_icon },
  "court": { icon: court_icon },
  "curiosity": { thumb: curiosity_thumb, icon: curiosity_icon },
  "dissent": { thumb: dissent_thumb, icon: dissent_icon },
  "dreaming": { thumb: dreaming_thumb, icon: dreaming_icon },
  "fact-freshness": { thumb: fact_freshness_thumb, icon: fact_freshness_icon },
  "field-life-vs-particle-life": { thumb: field_life_vs_particle_life_thumb, icon: field_life_vs_particle_life_icon },
  "gang": { thumb: gang_thumb, icon: gang_icon },
  "gang-kb": { thumb: gang_kb_thumb, icon: gang_kb_icon },
  "gelatin": { thumb: gelatin_thumb, icon: gelatin_icon },
  "heartbeat": { thumb: heartbeat_thumb, icon: heartbeat_icon },
  "hub": { thumb: hub_thumb, icon: hub_icon },
  "interiority": { thumb: interiority_thumb, icon: interiority_icon },
  "memory-scanner": { thumb: memory_scanner_thumb, icon: memory_scanner_icon },
  "meta": { thumb: meta_thumb, icon: meta_icon },
  "moto-g57-chrome-check": { thumb: moto_g57_chrome_check_thumb, icon: moto_g57_chrome_check_icon },
  "muse": { thumb: muse_thumb, icon: muse_icon },
  "neural-boids": { thumb: neural_boids_thumb, icon: neural_boids_icon },
  "neural-boids-phone-bench": { thumb: neural_boids_phone_bench_thumb, icon: neural_boids_phone_bench_icon },
  "nyx": { thumb: nyx_thumb, icon: nyx_icon },
  "nyx-2": { thumb: nyx_2_thumb, icon: nyx_2_icon },
  "organs": { thumb: organs_thumb, icon: organs_icon },
  "porn-clips-by-topic": { icon: porn_clips_by_topic_icon },
  "projects": { thumb: projects_thumb, icon: projects_icon },
  "refugia": { thumb: refugia_thumb, icon: refugia_icon },
  "research": { thumb: research_thumb, icon: research_icon },
  "self": { thumb: self_thumb, icon: self_icon },
  "simulationation": { thumb: simulationation_thumb, icon: simulationation_icon },
  "space-creation": { thumb: space_creation_thumb, icon: space_creation_icon },
  "space2": { thumb: space2_thumb, icon: space2_icon },
  "space3": { thumb: space3_thumb, icon: space3_icon },
  "spaces": { thumb: spaces_thumb, icon: spaces_icon },
  "the-brief-builder-questionnaire": { thumb: the_brief_builder_questionnaire_thumb, icon: the_brief_builder_questionnaire_icon },
  "trio-chat": { thumb: trio_chat_thumb, icon: trio_chat_icon },
  "vepa": { thumb: vepa_thumb, icon: vepa_icon },
  "vepa-gelatin": { thumb: vepa_gelatin_thumb, icon: vepa_gelatin_icon },
  "vepa-reference": { thumb: vepa_reference_thumb, icon: vepa_reference_icon },
};
