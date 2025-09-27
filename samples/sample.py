# Sample Python file with insecure code

SECRET_KEY = "myPythonSecret"  # hardcoded secret

def delete_user(user_id):
    print(f"Deleting user {user_id}")
    # missing authorization

def transfer_funds(from_user, to_user, amount):
    print(f"Transfer {amount} from {from_user} to {to_user}")
    # missing authorization

def greet(name):
    print(f"Hello {name}")  # safe function
