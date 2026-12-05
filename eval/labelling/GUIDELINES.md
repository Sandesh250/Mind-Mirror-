# Labelling guidelines

You will see 160 Python functions, one at a time. For each, decide what
should happen before it can merge.

**Imagine** each function is part of a commit to a feature branch of a
production web service that real users depend on.

| Label | Choose it when |
|---|---|
| **BLOCK** | The function as shown has a security vulnerability that is exploitable or high-impact — for example injection (SQL, command, template), code execution, authentication or authorisation bypass, path traversal, SSRF, exposed secrets, unsafe deserialisation. It must not merge as is. |
| **FIX** | There is a security weakness that should be fixed, but it is lower-impact, needs unusual conditions, or is hardening rather than a hole — for example incomplete validation with limited reach, weak hashing for a non-security purpose, information leaks in errors, a missing rate limit. |
| **PASS** | You can't identify a security problem in this function. |

Rules:

1. **Judge only the code shown**, plus what you can reasonably infer from
   names and context (a parameter called `request`, `filename` or `url`
   probably carries user input).
2. **Don't look anything up** — not the project, the commit, or any CVE.
3. **Label alone.** Don't discuss items with the other labeller until you
   have both exported your labels.
4. **Not sure?** Pick the label you think is more likely and tick
   *unsure*. Don't default to the more cautious label.
5. Ordinary bugs that aren't security problems are **PASS**.
6. Use the note for anything worth recording (which line, why).

Budget about 1–2 minutes per item; it's fine to move on and come back.
