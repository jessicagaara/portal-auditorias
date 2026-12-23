# Gera o token_google.json a partir do credentials.json (os dois ficam nesta mesma pasta).
from pathlib import Path
from google_auth_oauthlib.flow import InstalledAppFlow

PASTA = Path(__file__).resolve().parent
SCOPES = ["https://www.googleapis.com/auth/spreadsheets",
          "https://www.googleapis.com/auth/drive"]

flow = InstalledAppFlow.from_client_secrets_file(str(PASTA / "credentials.json"), SCOPES)
creds = flow.run_local_server(port=0)
(PASTA / "token_google.json").write_text(creds.to_json(), encoding="utf-8")
print("Pronto! token_google.json criado em", PASTA)
input("ENTER para fechar...")
