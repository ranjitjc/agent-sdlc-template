# How the agents work together

> Part of [The agent team](agents.md). Three diagrams: one step in detail, the whole life cycle, and who decides what. GitHub draws them from the Mermaid code below. Where you sign off is drawn in [Checkpoints, milestones and guards](checkpoints.md).

## Contents

- [One step, in detail](#one-step-in-detail)
- [The life cycle](#the-life-cycle)
- [How decisions are made](#how-decisions-are-made)
- [Who decides what](#who-decides-what)

## One step, in detail

Every piece of work goes through the Orchestrator. Specialists never talk to you or to each other directly, and the agent that wrote the work never reviews it.

```mermaid
sequenceDiagram
    actor You
    participant Orch as Orchestrator
    participant S as Specialist
    participant R as Reviewer
    You->>Orch: Asks for a change
    Orch->>S: Brief: goal, context, create, done means, constraints
    opt Blocked or unsure
        S-->>Orch: Numbered questions, each with a recommended answer
        Orch-->>You: Questions it can't answer from the plan or the files
        You->>Orch: Answers
        Orch->>S: Answers, word for word
    end
    S->>S: Writes the work and a report in docs/reviews/
    S-->>Orch: Five-line reply and the report's path
    Orch->>R: Review brief
    R-->>Orch: Pass, or changes with an owner for each
    opt Changes needed
        Orch->>S: Fixes, batched into one brief per owner
        Note over S,R: Back to review until it passes
    end
    Orch-->>You: Result and what is still open
```

## The life cycle

Purple boxes write the work; the six-sided boxes review it. The Orchestrator skips a phase the change doesn't touch and says so.

```mermaid
flowchart TD
    subgraph Define
        req["Requirements"] --> qa1{{"QA checks the requirements"}}
    end
    subgraph Design
        ux["UX"] --> ds["Design Systems"] --> ui["UI"]
        arch["Architect writes ADRs"] --> cr1{{"Code Reviewer checks the ADRs"}}
    end
    subgraph Develop
        be["Backend Build, first when the API or shared package changes"] --> fe["Frontend Build"]
        be --> ta["Test Author"]
    end
    subgraph Verify
        cr2{{"Code Reviewer"}} --> qa2{{"QA"}}
    end
    subgraph Release
        start(["You type /release"]) --> rel["Release"] --> rr{{"Release Reviewer: GO or NO-GO"}} --> merge(["You tag and merge"])
    end
    subgraph Operate
        ops["Operations, on a schedule"]
    end
    qa1 --> ux
    qa1 --> arch
    ui --> be
    cr1 --> be
    fe --> cr2
    ta --> cr2
    qa2 --> start
    merge --> ops
    ops -. "findings" .-> orch(["Orchestrator"])
    orch -. "new work" .-> req

    classDef writer fill:#EEEDFE,stroke:#534AB7,color:#3C3489
    classDef you fill:#EFEFEF,stroke:#5E5E5E,color:#444444
    class req,ux,ds,ui,arch,be,fe,ta,rel,ops writer
    class merge,orch,start you
```

Backend Build settles the API and the shared package first, then Frontend Build and Test Author run side by side; a change on one side only skips the other, and none of them writes another's files. Housekeeping (on Haiku) does the branch, commit, push and pull-request chores when the Orchestrator asks.

## How decisions are made

Each question goes to the cheapest place that can answer it: the plan or the files first, then you. Every review that fails sends batched fixes back to the owner, and the work comes round again. Nothing starts until you approve the plan, and the work stops at each of your checkpoints.

```mermaid
flowchart TD
    ask(["You ask for a change"]) --> unclear{"Anything unclear?"}
    unclear -- "Yes" --> batch["Orchestrator asks you, in one batch"] --> plan
    unclear -- "No" --> plan["Orchestrator picks the tier and plans the phases"]
    plan --> okplan{"You approve the plan?"}
    okplan -- "Changes" --> plan
    okplan -- "Yes" --> phase{"Does the next phase apply?"}
    phase -- "No" --> skip["Skip it and say so"] --> phase
    phase -- "Yes" --> brief["Brief the owner of the work"]
    brief --> blocked{"Owner blocked or unsure?"}
    blocked -- "Yes" --> known{"Answer in the plan or the files?"}
    known -- "Yes" --> orchans["Orchestrator answers"] --> brief
    known -- "No" --> youans["You answer, passed on word for word"] --> brief
    blocked -- "No" --> report["Owner writes the work and a report"]
    report --> review{"Reviewer passes it?"}
    review -- "Changes" --> fixes["Fixes batched by owner"] --> brief
    review -- "Pass" --> gate{"A checkpoint of yours here?"}
    gate -- "Yes" --> signoff{"You sign off?"}
    signoff -- "Changes" --> fixes
    signoff -- "Yes" --> isrel
    gate -- "No" --> isrel{"Was that the Release phase?"}
    isrel -- "No" --> phase
    isrel -- "Yes, GO" --> merge(["You tag and merge"])
    merge --> ops["Operations checks on a schedule"]
    ops --> found{"Anything found?"}
    found -- "Yes" --> ask
    found -- "No" --> ops
```

## Who decides what

| Decision | Who makes it | Who checks it |
| --- | --- | --- |
| Goal, scope, stack, budget | You, asked by the Orchestrator | |
| Tier, order of work, which phases to skip | Orchestrator | You approve the plan |
| The acceptance criteria and edge cases | Requirements | QA, then you approve them |
| The milestones | Architect | You approve them with the ADRs, before code |
| What the feature must do (FR, NFR, user stories) | Requirements | QA |
| Flows, states and copy | UX | QA |
| Tokens, components and their rules | Design Systems | QA |
| How each screen looks | UI | Design Systems, then QA |
| A new library, data store, protocol or security approach | Architect, in an ADR | Code Reviewer, then you |
| The server, the API and the shared rules in code | Backend Build, following the ADRs and the feature's contract | Code Reviewer, then QA |
| How the screens and components meet the design | Frontend Build | Code Reviewer, then QA |
| What "it works" means in a test | Test Author, from the requirements | Code Reviewer, then QA |
| Pass or changes | The reviewer for that phase | |
| When to cut a release | You, by typing `/release` | |
| Ship or not | Release Reviewer, GO or NO-GO | You |
| Merge, tag, deploy, delete anything | You | |

A design gap goes back to its owner (UX, UI or Design Systems), never filled in by Frontend Build. A missing message, rule or endpoint goes to Backend Build, not into the client. A new technical choice goes to the Architect before anyone builds on it.
