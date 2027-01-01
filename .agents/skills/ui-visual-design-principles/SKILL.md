---
name: ui-visual-design-principles
description: Apply these five visual design principles whenever designing or implementing application UIs — visual hierarchy, 8-point spacing grid, consistent typography scale, layered glass, and ambient lighting. Use for new screens, redesigns, component styling, layout, spacing, typography, theme, and UI polish work. Adapt the principles to the application's purpose and information architecture; prioritize usability, accessibility, consistency, and performance over decorative effects, and do not force glassmorphism or dark themes into every design.
---

# UI Visual Design Principles

When designing or implementing application UIs, follow these five visual design principles:

1. **Visual Hierarchy**
   - Prioritize important information.
   - Make primary actions and key metrics immediately visible.
   - Use size, weight, contrast, and positioning to establish importance.

2. **8-Point Spacing Grid**
   - Use multiples of 8px for primary spacing decisions.
   - Maintain consistent margins, padding, gaps, and component spacing.
   - Avoid arbitrary spacing values.

3. **Consistent Typography Scale**
   - Establish four primary typography levels: heading, subheading, body, and caption.
   - Use consistent font sizes, weights, and line heights.
   - Avoid unnecessary font-size variations.

4. **Layered Glass**
   - Use translucent surfaces, subtle borders, background blur, and shadows where appropriate.
   - Establish clear foreground and background layers.
   - Never sacrifice readability for visual effects.

5. **Ambient Lighting**
   - Use subtle gradients, radial glows, and soft shadows to create visual atmosphere.
   - Maintain a consistent color palette.
   - Avoid excessive gradients and distracting visual effects.

**Important:** Apply these principles according to the application's purpose and information architecture. Prioritize usability, accessibility, consistency, and performance over decorative effects. Do not force glassmorphism or dark themes into every design.

## Applying the principles

- Start from the app's existing purpose and information architecture; preserve all behavior and accessibility semantics.
- Define the hierarchy before styling: primary action, key metrics, section headings, supporting metadata.
- Use a small set of reusable tokens/classes for spacing, typography, surfaces, and controls instead of one-off values.
- Keep contrast, focus states, keyboard navigation, and readability above visual effects.
- Verify the result in a browser and run the project's tests/typecheck/build before considering the UI work complete.
