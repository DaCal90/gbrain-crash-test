# A recorded run is one text file: a line "== NAME" before the contents of each file. awk -v to=FOLDER -f unpack.awk RUN.txt
# The folders lists, has and second have to be there.
/^== / { if (f != "") close(f); if ($2 !~ /^[a-z0-9_][a-z0-9_.\/-]*$/ || $2 ~ /\.\./) exit 2; f = to "/" $2; printf "" > f; next }
{ print > f }
