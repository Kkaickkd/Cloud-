#!/bin/sh
# تشغيل اللعبة في المنزل بأمر واحد
cd "$(dirname "$0")"
if [ -z "$OWNER_PASSWORD" ]; then
  echo "ضع كلمة مرور مالك قوية أولًا، مثال:"
  echo "OWNER_USERNAME=walid OWNER_PASSWORD='كلمة-مرور-قوية-طويلة' ./start-home.sh"
  exit 1
fi
exec node start-home.js
