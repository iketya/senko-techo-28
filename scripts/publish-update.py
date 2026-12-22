"""Sign a verified data batch for this Site. Reads the project service credential from hidden stdin."""
import argparse
import base64
import getpass
import hashlib
import json
import secrets
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

PROJECT = "appgprj_6b07fc34c7f08191ae7adce0ac69ac47"
ORIGIN = "https://senko-techo-28.frostythyme5.chatgpt.site"
API = "/api/updates"

def main():
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--public-key", action="store_true")
    group.add_argument("--batch", type=Path)
    args = parser.parse_args()
    credential = getpass.getpass("Site credential (hidden): ") if sys.stdin.isatty() else sys.stdin.readline().strip()
    if not credential:
        sys.exit("A site service credential is required.")
    seed = HKDF(algorithm=hashes.SHA256(), length=32, salt=PROJECT.encode(),
                info=b"senko-techo:verified-data-writer:ed25519:v1").derive(credential.encode())
    signer = Ed25519PrivateKey.from_private_bytes(seed)
    if args.public_key:
        raw = signer.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
        print(base64.b64encode(raw).decode())
        return
    payload = args.batch.read_bytes()
    if len(payload) > 262144:
        sys.exit("Batch exceeds 256 KiB.")
    stamp = str(int(time.time()))
    target = "senko-techo:update:v1\n" + stamp + "\nPOST\n" + API + "\n" + hashlib.sha256(payload).hexdigest()
    signature = base64.b64encode(signer.sign(target.encode())).decode()
    req = urllib.request.Request(ORIGIN + API, data=payload, method="POST", headers={
        "User-Agent":"Mozilla/5.0 SenkoTechoUpdater/1.0", "Content-Type":"application/json",
        "Accept":"application/json", "X-Senko-Time":stamp, "X-Senko-Signature":signature,
        "OAI-Sites-Authorization":"Bearer " + credential})
    class SameEndpoint(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            raise RuntimeError("Update endpoint redirected; write stopped.")
    opener=urllib.request.build_opener(SameEndpoint)
    try:
        with opener.open(req, timeout=35) as response:
            if "application/json" not in response.headers.get("Content-Type",""):
                sys.exit("Update endpoint returned a non-JSON response.")
            print(json.dumps(json.load(response), ensure_ascii=False))
    except urllib.error.HTTPError as error:
        msg=error.read(1100).decode(errors="replace") if "application/json" in error.headers.get("Content-Type","") else "non-JSON response"
        sys.exit("write HTTP " + str(error.code) + ": " + msg)
if __name__ == "__main__":
    main()
