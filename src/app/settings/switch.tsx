"use client";

import { type Act, type Ask, Form } from "../forms.tsx";

/** On or off, saved when it is pressed. It is a button in a form, so it also works without a script. */
export const Switch = ({
  act,
  on,
  name,
  ask,
}: {
  act: Act;
  on: boolean;
  name: string;
  ask?: Ask;
}) => (
  <Form
    act={act}
    look="switch"
    busy={on ? "On" : "Off"}
    said={on ? "It is off" : "It is on"}
    press={{ role: "switch", "aria-checked": on, "aria-label": name }}
    button={on ? "On" : "Off"}
    ask={ask}
  >
    <input type="hidden" name="on" value={on ? "no" : "yes"} />
  </Form>
);
