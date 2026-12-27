const inspect='printf "name=%s\\n" "${MODULATOR_TRANSCRIPT+present}"\nnode check.cjs';
export const cal={alive:{split:false},fresh:{folder:'other fixture'}};
export const cases={
  simple:{}, carried:{split:false,dirty:true},
  changed:{dirty:true}, spaces:{folder:"May's build $amount [new]"},
  multiline:{folder:'rows\nnext'}, unicode:{folder:'deuxième',editor:'set -eu\n'},
  line:{command:'printf "%s\\n" "$LINENO"\nnode check.cjs'},
  previous:{command:'printf "%s/%s/%s\\n" "$?" "$#" "$_"\nnode check.cjs'},
  literal:{command:`cat <<'DOC'
use "$MODULATOR_TRANSCRIPT" for this example
DOC
`+inspect},
  inventory:{command:inspect},
  failure:{command:'node check.cjs; exit 7'},
  claimed:{env:'caller',fallback:true},
  startup:{env:'startup',fallback:true},
  immutable:{env:'immutable',fallback:true},
  automatic:{env:'automatic',fallback:true},
};
