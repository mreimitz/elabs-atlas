# Migration notes

This shim is temporary until the new resolver lands.

The build script still writes a `placeholder` value — that marker sits inside an
inline code span and is still a place to look, so it is kept and labelled.

```bash
# TODO: remove this stopgap once the loader ships
echo "temporary placeholder, delete me"
```

Everything in that fence is example text, not a promise this repo made.

The compatibility flag will be removed after the next release.
