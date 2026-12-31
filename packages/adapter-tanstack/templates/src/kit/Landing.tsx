// Smithable app kit: a landing page's layout and sections (src/kit/Landing*.tsx). Each is in a
// file of its own beside this one, which passes them on. The generated page composes them, and
// each section takes its texts as props. To change one, copy its file into src/custom/components/
// and edit the copy.
export { CallToAction } from "./LandingCallToAction";
export { Contact } from "./LandingContact";
export { Faq } from "./LandingFaq";
export { Features } from "./LandingFeatures";
export { Gallery } from "./LandingGallery";
export { Hero, type LandingShortcut } from "./LandingHero";
export {
  type LandingFooter,
  type LandingGroup,
  LandingLayout,
  type LandingSite,
} from "./LandingLayout";
export { MediaText } from "./LandingMediaText";
export { Pricing } from "./LandingPricing";
export { RecordCards } from "./LandingRecordCards";
export {
  type Band,
  type LandingImage,
  type LandingLink,
  Section,
  SectionPresentation,
} from "./LandingSection";
export { Testimonials } from "./LandingTestimonials";
export { TextSection } from "./LandingText";
