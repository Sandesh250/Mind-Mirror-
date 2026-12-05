# Labels

Put each labeller's export from `eval/labelling/label.html` here, named
`labels_<name>.csv`, then run `python -m eval.agreement` from the repository
root. It writes `disagreements.csv` and `gold_draft.csv` next to them; once
the disagreements are settled, save the completed draft as `gold.csv`.
